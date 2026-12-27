import { useEffect, useState, useRef, useMemo, useCallback, useLayoutEffect } from "react";
import type { TextareaHTMLAttributes } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "@core/api/client";
import { singleFlight } from "@core/api/singleFlight";
import FloatingNote from "./FloatingNote";
import HighlightableMarkdown from "./HighlightableMarkdown";
import { contentHighlightKey } from "@core/services/highlights";
import { isUnavailable } from "@core/services/aiDegrade";
import { setStudyFocus } from "@core/services/studyFocus";
import { findCornell, loadCornellFromStorage } from "@core/services/scoring";
import {
  cacheGet, cacheSet, cacheDel, cacheGetJSON,
  explainCacheKey, topicCacheKey, promptsCacheKey, topicsCacheKey,
  resourcesCacheKey, appendResources, hasResources,
} from "@core/services/localCache";
import { useSkillStore } from "@core/stores/skillStore";
import { useAuthStore } from "@core/stores/authStore";
import { userTopicsKeyOf, loadUserTopics, saveUserTopics as persistUserTopics } from "@core/services/userTopics";
import { useAnnotationStore } from "@core/stores/annotationStore";
import type { NoteAnchor } from "@core/stores/annotationStore";
import AnnotationRail from "@web/components/AnnotationRail";
import NotePage from "@web/components/NotePage";
import { LineagePage, NoteTocDrawer } from "@web/components/NoteNavigator";
import { useFeynmanStore } from "@core/stores/feynmanStore";
import { type GraphNode, findSticky } from "@core/models/skill";
import AIErrorBox from "./AIErrorBox";
import ElapsedTime from "./ElapsedTime";

interface StepData {
  title: string;
  description: string;
  topics: string[];
  stepNumber: number;
  estimated_hours: number;
  /** 这个单元覆盖的图谱顶层节点 id（② 之后生成的计划才有，旧计划没有） */
  nodeIds?: string[];
}

interface LearningPanelProps {
  open: boolean;
  onClose: () => void;
  onAddResource?: (title: string, url?: string) => void;
  skillName: string;
  skillId: number;
  step: StepData;
  requiredLevel: string;
  stepType?: string;
  /** 本单元分到的图谱块（含子树）。空数组 = 没图谱，退回 AI 自产关键词那套 */
  block?: GraphNode[];
  /** 从费曼浮窗点「问一问」/「自加主题」：每次递增，面板收到后执行一次 */
  chatSignal?: number;
  addTopicSignal?: number;
  /** 从工作台「扩展内容」点进来：打开后直接展示这个自加主题的深入讲解 */
  initialTopic?: string;
  /** 从收藏 / 深链直接打开某条便签的讲解页 */
  initialNoteId?: string | null;
  /** 当前打开的便签页变化时同步给路由（null = 回到单元讲解） */
  onNoteChange?: (noteId: string | null) => void;
}

/** 深入讲解入口：有图谱块就用块的下一层（结论 10「往下再拆一层」），否则用 AI 关键词 */
interface TopicEntry {
  title: string;
  /** 图谱节点的 id，点了要把它交给后端当内容边界；AI 关键词没有 */
  nodeId?: string;
}

/** 深入讲解入口列表 —— 渲染按钮和恢复缓存共用这一份，别在恢复循环里另列一遍。
 *  目前来源：图谱块的子节点（带 nodeId）/ 概述自产的关键词（无图谱的老计划）；
 *  费曼等后续来源也接进这里，缓存键沿用 title。 */
export function learningEntries(block: GraphNode[], keywords: string[]): TopicEntry[] {
  if (block.length) {
    return block.flatMap((n) => (n.children ?? []).map((c) => ({ title: c.title, nodeId: c.id })));
  }
  return keywords.map((t) => ({ title: t }));
}

/** 标题去重用的归一化：忽略大小写与空白 */
export function normalizeTopicTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, "");
}

/** 便签栏当前显示哪些内容块的便签：单元层 = 主讲解 + 当前打开的深入讲解。
 *  主讲解一直显示在上面，它的「问一问」便签不能因为打开了知识点就消失。 */
export function railContentKeys(
  activeNoteId: string | null,
  activeTopic: string | null,
  mainKey: string,
  topicKey: string,
): string[] {
  if (activeNoteId) return [`note:${activeNoteId}`];
  if (activeTopic) return [mainKey, topicKey];
  return [mainKey];
}

/** 深入讲解开关：再点一次已打开的知识点 = 收起 */
export function toggleTopic(current: string | null, clicked: string): string | null {
  return current === clicked ? null : clicked;
}

/** 图谱 / AI 关键词入口 + 用户自加主题，去重后合并成一份（自加的带标记） */
export function mergeTopicEntries(
  entries: TopicEntry[],
  userTopics: string[]
): (TopicEntry & { selfAdded?: boolean })[] {
  const seen = new Set(entries.map((e) => normalizeTopicTitle(e.title)));
  const extra: (TopicEntry & { selfAdded: true })[] = [];
  for (const raw of userTopics) {
    const title = raw.trim();
    const key = normalizeTopicTitle(title);
    if (!title || seen.has(key)) continue;
    seen.add(key);
    extra.push({ title, selfAdded: true });
  }
  return [...entries, ...extra];
}

/* ─── Cornell shape ─── */
interface CornellData {
  cues: string[];
  notes: string;
  summary: string;
}

/** 自动长高的 textarea：内容变短 / 清空时也要缩回去。
 *  过去用内联 ref 只在 value 非空时量高度，退出重进或清空输入框会留下空白行。 */
export function AutoGrowTextarea({
  value, className, ...props
}: { value: string; className?: string } & Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>, "value" | "className"
>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const fit = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, []);
  useLayoutEffect(() => { fit(); }, [value, fit]);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    let width = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth === width) return; // 只跟宽度：高度变化是 fit 自己改的
      width = el.clientWidth;
      fit();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit]);
  return <textarea {...props} ref={ref} value={value} className={className} />;
}

/* ─── Helpers ─── */
function extractLinks(md: string): { text: string; url: string }[] {
  const result: { text: string; url: string }[] = [];
  const re = /\[([^\]]+)\]\(([^)]+)\)/g;
  let m;
  while ((m = re.exec(md)) !== null) {
    if (m[2].startsWith("http")) result.push({ text: m[1], url: m[2] });
  }
  return result;
}

/* 后端异常时返回 200 + 降级文案，用共享助手识别并转入错误态 */
const TOPIC_UNAVAILABLE = "AI 暂不可用，请稍后再试。";

/** 单元概述请求的起始时刻（key = eKey）。模块级 = 切页卸载后仍在 —— 回来时间接着累计。
 *  ponytail: 只活在本页会话；整页刷新后请求本身已丢，新请求从 0 计时是对的。 */
const explainStartedAtByKey = new Map<string, number>();

function activeTopicKey(skillId: number, stepNum: number) {
  return `active_topic__${skillId}__step${stepNum}`;
}
/* 老便签存在浏览器里（搬服务端之前）。只在服务端没有时认领一次，认领后删本地 */
function legacyStickyKey(skillId: number, stepNum: number) {
  return `sticky__${skillId}__step${stepNum}`;
}

/* ─── Easing constants ─── */
const PANEL_EASING = "cubic-bezier(0.16, 1, 0.3, 1)";
const PANEL_DURATION = 500;

/** 单元学习面板默认占视口 67%（拖拽上限 70%，窄屏保底 360） */
const defaultPanelWidth = () =>
  Math.max(360, Math.min(window.innerWidth * 0.7, Math.round(window.innerWidth * 0.67)));

export default function LearningPanel({
  open,
  onClose,
  onAddResource,
  skillName,
  skillId,
  step,
  requiredLevel,
  stepType,
  block = [],
  chatSignal = 0,
  addTopicSignal = 0,
  initialTopic,
  initialNoteId,
  onNoteChange,
}: LearningPanelProps) {
  /* ── AI explanation (cached) ── */
  const [explanation, setExplanation] = useState("");
  const [explanationLoading, setExplanationLoading] = useState(false);
  const [explanationStartedAt, setExplanationStartedAt] = useState<number | null>(null);
  const [explanationError, setExplanationError] = useState("");

  /* ── 学习资源：与讲解并发请求，拿到后追加到正文末尾（2026-10-28 从讲解里拆出） ── */
  const [resources, setResources] = useState("");
  const [topicResources, setTopicResources] = useState<Record<string, string>>({});

  /* ── Topic Q&A (cached) ── */
  const [activeTopic, setActiveTopic] = useState<string | null>(null);
  const [topicAnswers, setTopicAnswers] = useState<Record<string, string>>({});
  const [topicLoading, setTopicLoading] = useState<Record<string, boolean>>({});

  /* ── 单元概述返回的知识点关键词（无图谱时驱动深入讲解按钮，不再用学习计划的 topics） ── */
  const [topicKeywords, setTopicKeywords] = useState<string[]>([]);

  /* 笔记挂在哪一块：有图谱就按节点 id，老计划退回步骤号。跟后端 unit_key 同一个约定 */
  const unitKey = useMemo(
    () => (step.nodeIds?.length ? step.nodeIds.join(",") : `step${step.stepNumber}`),
    [step.nodeIds, step.stepNumber]
  );

  /* ── 用户自加主题（不参与费曼诊断 / 不进图谱）：按 用户+技能+单元 存 localStorage ── */
  const user = useAuthStore((s) => s.user);
  const [userTopics, setUserTopics] = useState<string[]>([]);
  const [addingTopic, setAddingTopic] = useState(false);
  const [newTopic, setNewTopic] = useState("");
  const newTopicRef = useRef<HTMLInputElement>(null);
  const initialTopicDone = useRef<string | null>(null);
  const activeTopicRef = useRef<HTMLDivElement | null>(null);
  const userTopicsKey = useMemo(
    () => userTopicsKeyOf(user?.id, skillId, unitKey),
    [user?.id, skillId, unitKey]
  );

  useEffect(() => {
    setUserTopics(loadUserTopics(userTopicsKey));
  }, [userTopicsKey]);

  const saveUserTopics = useCallback((list: string[]) => {
    setUserTopics(list);
    persistUserTopics(userTopicsKey, list);
  }, [userTopicsKey]);

  /* 深入讲解入口。有图谱块就取块的下一层 —— 这是「往下再拆一层」的落点，
     且每个入口都带节点 id，点进去的内容边界由后端按同一棵树渲染。
     没图谱（旧计划）退回 AI 从概述里自产的关键词。 */
  const topicEntries: TopicEntry[] = useMemo(
    () => learningEntries(block, topicKeywords),
    [block, topicKeywords]
  );

  /* 自加主题与图谱/关键词入口合并成一份：渲染、恢复缓存、建议问题都用它 */
  type Entry = TopicEntry & { selfAdded?: boolean };
  const allTopicEntries: Entry[] = useMemo(
    () => mergeTopicEntries(topicEntries, userTopics),
    [topicEntries, userTopics]
  );

  /* 自加主题的讲解缓存：重开单元时按条目恢复，和图谱入口同一套 key */
  useEffect(() => {
    if (!open || !userTopics.length) return;
    let alive = true;
    (async () => {
      const loaded: Record<string, string> = {};
      for (const title of userTopics) {
        const value = await cacheGet(topicCacheKey(skillId, step.stepNumber, title));
        if (value) loaded[title] = value;
      }
      if (alive && Object.keys(loaded).length) {
        setTopicAnswers((prev) => ({ ...loaded, ...prev }));
      }
    })();
    return () => { alive = false; };
  }, [open, userTopics, skillId, step.stepNumber]);


  /* ── Cornell ── */
  const { fetchNotes, saveNote } = useSkillStore();
  const [prompts, setPrompts] = useState<string[]>([]);
  const [promptsLoading, setPromptsLoading] = useState(false);
  const [cornell, setCornell] = useState<CornellData>({ cues: [], notes: "", summary: "" });

  /* ── Floating note ── */
  const [showFloatingNote, setShowFloatingNote] = useState(false);
  const [feynmanJumping, setFeynmanJumping] = useState(false);
  const navigate = useNavigate();
  /** 划词点「问一问」：把选中段交给右侧便签栏，挂一条锚定便签 */
  const [askReq, setAskReq] = useState<{ seq: number; anchor: NoteAnchor } | null>(null);
  /** 便签嵌套页栈：空 = 单元学习；末尾 = 当前打开的便签页 */
  const [noteStack, setNoteStack] = useState<string[]>([]);
  const activeNoteId = noteStack.length ? noteStack[noteStack.length - 1] : null;
  const [reduceMotion, setReduceMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReduceMotion(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  /** 追溯链条独立页 / 目录抽屉 */
  const [showLineage, setShowLineage] = useState(false);
  const [showToc, setShowToc] = useState(false);
  /** 从追溯链条点进便签页时记下的栈深度：返回到这一层时回到追溯链条 */
  const [lineageEntryDepth, setLineageEntryDepth] = useState<number | null>(null);
  const mainContentKey = contentHighlightKey(skillId, step.stepNumber);
  const railKeys = useMemo(
    () =>
      railContentKeys(
        noteStack.length ? noteStack[noteStack.length - 1] : null,
        activeTopic,
        mainContentKey,
        activeTopic ? contentHighlightKey(skillId, step.stepNumber, activeTopic) : "",
      ),
    [noteStack, activeTopic, mainContentKey, skillId, step.stepNumber],
  );
  /** 本单元便签：用于在正文里画出锚点（顶层、锚在当前内容块的） */
  const annNotes = useAnnotationStore((s) => s.notes[`${skillId}__${unitKey}`]) ?? [];

  // 便签被删除（右键菜单 / 别处移除）后，把当前便签页栈裁回仍存在的层级
  useEffect(() => {
    const ids = new Set(annNotes.map((n) => n.id));
    setNoteStack((s) => {
      const next = s.filter((id) => ids.has(id));
      return next.length === s.length ? s : next;
    });
  }, [annNotes]);

  // 收藏 / 深链直达：便签树拉回来之后打开对应便签的讲解页
  const initialNoteDone = useRef<string | null>(null);
  useEffect(() => {
    if (!open) { initialNoteDone.current = null; return; }
    if (!initialNoteId) return;
    const key = `${skillId}__${unitKey}::${initialNoteId}`;
    if (initialNoteDone.current === key) return;
    if (!annNotes.some((n) => n.id === initialNoteId)) return;
    initialNoteDone.current = key;
    setNoteStack([initialNoteId]);
  }, [open, initialNoteId, annNotes, skillId, unitKey]);
  const mainNoteAnchors = useMemo(
    () => annNotes
      .filter((n) => n.parentId === null && n.anchor?.contentKey === mainContentKey)
      .map((n) => ({ id: n.id, text: n.anchor!.text, start: n.anchor!.start })),
    [annNotes, mainContentKey]
  );
  const topicNoteAnchors = useMemo(() => {
    if (!activeTopic) return [];
    const key = contentHighlightKey(skillId, step.stepNumber, activeTopic);
    return annNotes
      .filter((n) => n.parentId === null && n.anchor?.contentKey === key)
      .map((n) => ({ id: n.id, text: n.anchor!.text, start: n.anchor!.start }));
  }, [annNotes, activeTopic, skillId, step.stepNumber]);
  const [sticky, setStickyState] = useState("");
  const stickyPosKey = `sticky__${skillId}__step${step.stepNumber}`;

  /* ── UI ── */
  const [previewMode, setPreviewMode] = useState(false);
  const [addedLinks, setAddedLinks] = useState<Set<string>>(new Set());
  const [panelWidth, setPanelWidth] = useState(defaultPanelWidth);
  /** 全屏：铺满视口，关掉拖拽与背景遮罩 */
  const [maximized, setMaximized] = useState(!!initialNoteId);
  const [rendered, setRendered] = useState(false);
  const [visible, setVisible] = useState(false);

  /* ── Drag refs ── */
  const isDragging = useRef(false);
  const dragStartX = useRef(0);
  const dragStartWidth = useRef(defaultPanelWidth());

  /* ── Keys ── */
  const eKey = useMemo(() => explainCacheKey(skillId, step.stepNumber), [skillId, step.stepNumber]);
  const pKey = useMemo(() => promptsCacheKey(skillId, step.stepNumber), [skillId, step.stepNumber]);
  const aKey = useMemo(() => activeTopicKey(skillId, step.stepNumber), [skillId, step.stepNumber]);
  const tkKey = useMemo(() => topicsCacheKey(skillId, step.stepNumber), [skillId, step.stepNumber]);

  /* 资源/讲解请求可能比「切单元」慢得多：响应回来时对一下当前上下文，
     别把上一个单元的资源拼到新单元头上。loadedCtxRef 标记已加载的单元，用于切步时清旧状态 */
  const ctxKey = `${skillId}__${step.stepNumber}`;
  const ctxRef = useRef(ctxKey);
  const loadedCtxRef = useRef(ctxKey);
  useEffect(() => { ctxRef.current = ctxKey; }, [ctxKey]);

  /* ── Save timer ── */
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 笔记存服务端（不再进 localStorage）：留在浏览器里，服务端拿不到原文，问一问（结论 5）就无从谈起
  const saveCornell = useCallback((data: CornellData) => {
    // 返回 promise：问一问发起前要先 flush —— 自动保存有 400ms 防抖，刚敲完就问会读到上一版
    return saveNote(skillId, unitKey, { cornell: JSON.stringify(data) })
      .catch(() => { /* 自动保存失败不打断，下次改动再存 */ });
  }, [skillId, unitKey, saveNote]);

  // 随手记独立存储（`skill_notes.sticky`），不写进 Cornell 笔记栏
  const setSticky = useCallback((text: string) => {
    setStickyState(text);
    return saveNote(skillId, unitKey, { sticky: text })
      .catch(() => { /* 自动保存失败不打断 */ });
  }, [skillId, unitKey, saveNote]);

  /** 去这个单元自己的费曼房间；没有就建一个（一个单元一个房间） */
  const createTopic = useFeynmanStore((s) => s.createTopic);
  const goFeynman = async () => {
    if (feynmanJumping) return;
    setFeynmanJumping(true);
    const back = encodeURIComponent(`/skills/${skillId}?unit=${step.stepNumber}`);
    const unitIds = step.nodeIds ?? [];
    const sameUnit = (ids: string[]) =>
      ids.length === unitIds.length && ids.every((id) => unitIds.includes(id));
    try {
      const rooms = await api.get<{ id: number; skill_id: number | null; status: string; topic_ids?: string[] }[]>(
        "/api/feynman/topics",
      );
      let hit = unitIds.length
        ? rooms.find((r) => r.skill_id === skillId && sameUnit(r.topic_ids ?? []))
        : rooms.find((r) => r.skill_id === skillId && r.status !== "completed")
          ?? rooms.find((r) => r.skill_id === skillId);
      let roomId: number | undefined = hit?.id;
      if (!roomId) {
        const created = await createTopic({
          skill_id: skillId,
          node_ids: unitIds.length ? unitIds : undefined,
          name: `${skillName}·${step.title}`,
        });
        roomId = created.id;
      }
      navigate(`/feynman/${roomId}?back=${back}`);
    } catch {
      navigate(`/feynman?back=${back}`);
    } finally {
      setFeynmanJumping(false);
    }
  };

  /* ── Mount / unmount animation ── */
  useEffect(() => {
    if (open) {
      setRendered(true);
      setMaximized(!!initialNoteId); // 只有收藏深链直入问一问默认放大；普通打开用默认宽度
      setNoteStack([]); // 每次打开回到单元学习层
      setShowLineage(false);
      setShowToc(false);
      setLineageEntryDepth(null);
      requestAnimationFrame(() => requestAnimationFrame(() => setVisible(true)));
    } else {
      setVisible(false);
      setNoteStack([]);
      setShowLineage(false);
      setShowToc(false);
      setLineageEntryDepth(null);
      setMaximized(false); // 关掉后下次普通打开回到默认宽度
      const t = setTimeout(() => setRendered(false), PANEL_DURATION + 50);
      return () => clearTimeout(t);
    }
  }, [open]);

  /* ── 全屏时 Esc 还原（不关面板，交给右上角 ×） ── */
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (maximized) setMaximized(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, maximized]);

  /* ── Load data when panel becomes visible ── */
  useEffect(() => {
    if (!visible) return;
    let alive = true;
    if (loadedCtxRef.current !== ctxKey) {
      loadedCtxRef.current = ctxKey;
      setResources("");
      setTopicResources({});
      setTopicLoading({});
    }

    (async () => {
      // 1. 单元概述（缓存；降级文案视为未缓存）
      const cachedExplanation = await cacheGet(eKey);
      if (!alive) return;
      const hasExplanation = !!cachedExplanation && !isUnavailable(cachedExplanation);
      // 旧缓存把资源内联在讲解里；识别到就不再补，否则页面上会出现两份资源
      const hasInlineResources = !!cachedExplanation && hasResources(cachedExplanation);
      if (hasExplanation) { setExplanation(cachedExplanation!); setExplanationLoading(false); }
      else { setExplanationLoading(true); }

      // 2. Cornell + 便签（服务端）
      const notes = await fetchNotes(skillId);
      if (!alive) return; // 切到别的单元了，别把上一条笔记按到这个单元头上（会被自动保存写错位置）
      const mine = findCornell(notes, unitKey);
      if (mine) {
        setCornell(mine);
      } else {
        // 服务端还没有 —— 认领浏览器里的老笔记（搬服务端之前写的），推上去，别让用户白写
        const legacy = loadCornellFromStorage(skillId, step.stepNumber);
        setCornell(legacy ?? { cues: [], notes: "", summary: "" });
        if (legacy) saveNote(skillId, unitKey, { cornell: JSON.stringify(legacy) }).catch(() => {});
      }
      let serverSticky = findSticky(notes, unitKey);
      if (!serverSticky) {
        // 老便签也是浏览器里的，认领一次后删本地键（位置键保留，重开还在原地）
        try { serverSticky = localStorage.getItem(legacyStickyKey(skillId, step.stepNumber)) || ""; } catch { /* ignore */ }
        if (serverSticky) saveNote(skillId, unitKey, { sticky: serverSticky }).catch(() => {});
      }
      try { localStorage.removeItem(legacyStickyKey(skillId, step.stepNumber)); } catch { /* ignore */ }
      setStickyState(serverSticky);

      // 3. 知识点关键词 + 深入讲解缓存（降级文案视为未缓存，点击时重新请求）
      const kw = (await cacheGetJSON<string[]>(tkKey)) ?? [];
      if (!alive) return;
      setTopicKeywords(kw);
      // 按「按钮列表」恢复，而不是只按 AI 关键词 —— 图谱子点标题和关键词常对不上，
      // 过去点过的深入讲解退出单元再进来就只剩标题恰好相同的那一条
      const entries = learningEntries(block, kw);
      const answers = await Promise.all(
        entries.map(async ({ title: t }) => {
          const answer = await cacheGet(topicCacheKey(skillId, step.stepNumber, t));
          const res = await cacheGet(resourcesCacheKey(skillId, step.stepNumber, t));
          return [t, answer, res] as const;
        })
      );
      if (!alive) return;
      const loaded: Record<string, string> = {};
      const loadedRes: Record<string, string> = {};
      answers.forEach(([t, a, r]) => {
        if (a && !isUnavailable(a)) loaded[t] = a;
        if (r) loadedRes[t] = r;
      });
      setTopicAnswers((prev) => ({ ...prev, ...loaded }));
      setTopicResources((prev) => ({ ...prev, ...loadedRes }));
      // 面板不卸载后切换 step 会残留上一个 step 的 activeTopic，重开/切步时归零。
      // 自加主题不在 learningEntries 里，必须一起算 —— 否则刚点「扩展内容」就被这里清掉
      const keepTitles = new Set([
        ...entries.map((e) => e.title),
        ...loadUserTopics(userTopicsKey),
        ...(initialTopic ? [initialTopic] : []),
      ]);
      setActiveTopic((prev) => (prev && !keepTitles.has(prev) ? null : prev));

      // 4. 没有缓存的概述就生成；资源独立并发（缓存命中直接回填；旧内联缓存不补）
      if (!hasExplanation) fetchExplanation();
      if (!hasInlineResources) fetchResources("");

      // 5. 线索提示
      const cachedPrompts = await cacheGet(pKey);
      if (!alive) return;
      if (cachedPrompts) {
        try { setPrompts(JSON.parse(cachedPrompts)); } catch { /* 坏缓存当没有 */ }
        setPromptsLoading(false);
      } else {
        setPromptsLoading(true);
        api.post<{ questions: string[] }>("/api/ai/cornell-prompts", {
          skill_name: skillName,
          step_title: step.title,
          topics: kw.length ? kw : (step.topics || []),
        }).then((data) => {
          if (!alive) return;
          const qs = data.questions || [];
          setPrompts(qs);
          setPromptsLoading(false);
          void cacheSet(pKey, JSON.stringify(qs));
        }).catch(() => { if (alive) setPromptsLoading(false); });
      }
    })();

    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, skillId, unitKey, step.stepNumber, tkKey]);

  /* ── Auto-save cornell ── */
  useEffect(() => {
    if (!visible) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => saveCornell(cornell), 400);
    return () => { if (saveTimer.current) clearTimeout(saveTimer.current); };
  }, [cornell, visible, saveCornell]);

  /* ── Save on close ── */
  useEffect(() => {
    if (!visible && (cornell.cues.some(c => c?.trim()) || cornell.notes.trim() || cornell.summary.trim())) {
      saveCornell(cornell);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  /* ── Ask topic ── */
  const askTopic = (topic: string, nodeId?: string, selfAdded = false) => {
    const ctx = ctxKey;
    setActiveTopic(topic);
    try { localStorage.setItem(aKey, topic); } catch { /* ignore */ }
    const answer = topicAnswers[topic];
    const needAnswer = !answer || answer === TOPIC_UNAVAILABLE;
    // 讲解与资源并发：首次点击 / 缓存缺资源时都补；旧缓存已内联资源的不再补
    const needResources = !topicResources[topic] && !(answer && hasResources(answer));
    if (!needAnswer && !needResources) return;

    if (needResources) fetchResources(topic);
    if (topicLoading[topic] || !needAnswer) return;

    setTopicLoading((prev) => ({ ...prev, [topic]: true }));
    api.post<{ explanation: string; topic_keywords?: string[] }>("/api/ai/explain-topic", {
      skill_name: skillName,
      step_title: step.title,
      step_description: step.description,
      topic,
      step_type: stepType || "concept",
      required_level: requiredLevel,
      skill_id: skillId,
      step_number: step.stepNumber,
      // 点图谱节点进来时，把该节点的子树交给后端当内容边界（结论 10）
      // 自加主题不在图谱里：不传 node_ids，后端按「用户自加」讲，不参与考核
      node_ids: selfAdded ? [] : nodeId ? [nodeId] : [],
      user_topic: selfAdded,
    }).then((data) => {
      const content = data.explanation || "";
      if (isUnavailable(content)) {
        if (ctxRef.current === ctx) {
          setTopicAnswers((prev) => ({ ...prev, [topic]: TOPIC_UNAVAILABLE }));
          setTopicLoading((prev) => ({ ...prev, [topic]: false }));
        }
        return;
      }
      void cacheSet(topicCacheKey(skillId, step.stepNumber, topic), content);
      if (ctxRef.current !== ctx) return;
      setTopicAnswers((prev) => ({ ...prev, [topic]: content }));
      setTopicLoading((prev) => ({ ...prev, [topic]: false }));
    }).catch(() => {
      if (ctxRef.current !== ctx) return;
      setTopicAnswers((prev) => ({ ...prev, [topic]: TOPIC_UNAVAILABLE }));
      setTopicLoading((prev) => ({ ...prev, [topic]: false }));
    });
  };

  /* 加一个自加主题：去重 / 限 10 个 / 40 字，保存后直接出讲解 */
  const addUserTopic = () => {
    const title = newTopic.trim();
    if (!title) return;
    const dup = allTopicEntries.find(
      (e) => normalizeTopicTitle(e.title) === normalizeTopicTitle(title)
    );
    setAddingTopic(false);
    setNewTopic("");
    if (dup) {
      askTopic(dup.title, dup.nodeId, !!dup.selfAdded);
      return;
    }
    if (userTopics.length >= 10) return;
    saveUserTopics([...userTopics, title]);
    askTopic(title, undefined, true);
  };

  /* 工作台「扩展内容」：打开面板后直接展示指定的自加主题讲解并滚到它 */
  useEffect(() => {
    if (!open) { initialTopicDone.current = null; return; }
    if (!initialTopic) return;
    const key = `${unitKey}::${initialTopic}`;
    if (initialTopicDone.current === key) return;
    let alive = true;
    (async () => {
      const cached = await cacheGet(topicCacheKey(skillId, step.stepNumber, initialTopic));
      if (!alive) return; // StrictMode 第一次 setup 会被 cleanup 取消，别在这里占住 key
      initialTopicDone.current = key;
      if (cached) {
        setTopicAnswers((prev) => ({ ...prev, [initialTopic]: cached }));
        setActiveTopic(initialTopic);
      } else {
        // 没缓存直接生成（自加主题不进图谱，按 user_topic 讲）
        askTopic(initialTopic, undefined, true);
      }
      // 等 activeTopic 的容器渲染出来再滚，避免用户自己往下翻
      requestAnimationFrame(() => requestAnimationFrame(() => {
        activeTopicRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      }));
    })();
    return () => { alive = false; };
  }, [open, initialTopic, unitKey, skillId, step.stepNumber]);

  /* 单元面板打开时，学习时间从「技能」切到「这个单元」；关闭后切回技能 */
  useEffect(() => {
    if (!open) return;
    const path = `/skills/${skillId}`;
    setStudyFocus({ path, key: `unit:${skillId}:${unitKey}`, label: step.title });
    return () => setStudyFocus({ path, key: `skill:${skillId}`, label: skillName });
  }, [open, skillId, unitKey, step.title, skillName]);

  /* 费曼浮窗：点「自加主题」触发一次（「问一问」已改为右侧划词便签，chatSignal 交给 AnnotationRail） */
  useEffect(() => {
    if (addTopicSignal > 0) {
      setAddingTopic(true);
      requestAnimationFrame(() => newTopicRef.current?.focus());
    }
  }, [addTopicSignal]);

  /* ── Cue update ── */
  const setCueAnswer = useCallback((idx: number, val: string) => {
    setCornell((prev) => {
      const cues = [...prev.cues];
      cues[idx] = val;
      return { ...prev, cues };
    });
  }, []);

  /* ── Retry fetch ── */
  // 防重入 + 计时锚点都放模块级（singleFlight / explainStartedAtByKey）：
  // 离开页面时组件卸载，请求和计时都还在 —— 回来复用同一次请求，时间从最初发出时刻接着算，
  // 也不会因为重挂再发一次（双生成）。
  const fetchExplanation = useCallback((force = false) => {
    const ctx = ctxKey;
    if (force || !explainStartedAtByKey.has(eKey)) explainStartedAtByKey.set(eKey, Date.now());
    setExplanationStartedAt(explainStartedAtByKey.get(eKey)!);
    setExplanationLoading(true);
    setExplanationError("");
    singleFlight(`explain:${eKey}`, () =>
      api.post<{ explanation: string; topic_keywords?: string[] }>("/api/ai/explain-topic", {
        skill_name: skillName,
        step_title: step.title,
        step_description: step.description,
        topic: "",
        step_type: stepType || "concept",
        required_level: requiredLevel,
        skill_id: skillId,
        step_number: step.stepNumber,
        node_ids: step.nodeIds ?? [],
      })
    ).then((data) => {
      const content = data.explanation || "";
      if (isUnavailable(content)) {
        if (ctxRef.current === ctx) setExplanationError("AI 服务暂不可用，请稍后再试");
        return;
      }
      void cacheSet(eKey, content);
      // 切回别的单元后迟到的响应只入缓存，不覆盖当前单元屏幕上的内容
      if (ctxRef.current !== ctx) return;
      setExplanation(content);
      const kws = Array.isArray(data.topic_keywords) ? data.topic_keywords : [];
      setTopicKeywords(kws);
      void cacheSet(tkKey, JSON.stringify(kws));
    }).catch(() => {
      if (ctxRef.current === ctx) setExplanationError("AI 服务暂不可用，请稍后再试");
    }).finally(() => {
      explainStartedAtByKey.delete(eKey);
      if (ctxRef.current === ctx) setExplanationLoading(false);
    });
  }, [skillName, step.title, step.description, step.nodeIds, step.stepNumber, stepType, requiredLevel, eKey, tkKey, ctxKey]);

  /* ── 学习资源（独立端点，与讲解并发；失败静默，不把讲解标成不可用） ── */
  const fetchResources = useCallback((topic = "") => {
    const key = resourcesCacheKey(skillId, step.stepNumber, topic);
    const ctx = ctxKey;
    singleFlight(`resources:${key}`, async () => {
      const cached = await cacheGet(key);
      if (cached) return cached;
      const data = await api.post<{ resources?: string }>("/api/ai/recommend-resources", {
        skill_name: skillName,
        step_title: step.title,
        topic,
      });
      const block = data.resources || "";
      if (block) void cacheSet(key, block);
      return block;
    }).then((block) => {
      if (!block || ctxRef.current !== ctx) return; // 已切到别的单元，别拼错地方
      if (topic) setTopicResources((prev) => ({ ...prev, [topic]: block }));
      else setResources(block);
    }).catch(() => { /* 资源失败不影响讲解，下次打开会重试 */ });
  }, [skillName, skillId, step.stepNumber, step.title, ctxKey]);

  /* 重新生成单元概述：清缓存 + 重新请求（缓存命中会永远显示旧内容，必须显式清除） */
  const handleRegenerateExplanation = async () => {
    await Promise.all([cacheDel(eKey), cacheDel(tkKey)]);
    setExplanation("");
    setExplanationError("");
    setTopicKeywords([]);
    if (!resources) fetchResources("");
    fetchExplanation(true);
  };

  /* ── Links（资源块拼进同一个 markdown 串，链接一起提取） ── */
  const explanationMarkdown = appendResources(explanation, resources);
  const links = useMemo(() => extractLinks(explanationMarkdown), [explanationMarkdown]);
  const allTopicAnswers = Object.values(topicAnswers).join("\n\n");
  // 知识点添加为资源时附带的引用链接（取讲解中的第一个），无则仅记录标题
  const activeTopicLink = useMemo(
    () => (activeTopic
      ? extractLinks(appendResources(topicAnswers[activeTopic] || "", topicResources[activeTopic] || ""))[0]?.url
      : undefined),
    [activeTopic, topicAnswers, topicResources]
  );

  const handleAddLink = (title: string, url: string) => {
    if (onAddResource) onAddResource(title, url);
    setAddedLinks((prev) => new Set(prev).add(url));
  };

  /* ── Drag handlers ── */
  const handleDragStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    isDragging.current = true;
    dragStartX.current = e.clientX;
    dragStartWidth.current = panelWidth;
  }, [panelWidth]);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isDragging.current) return;
      const diff = dragStartX.current - e.clientX;
      const w = Math.max(360, Math.min(window.innerWidth * 0.7, dragStartWidth.current + diff));
      setPanelWidth(w);
    };
    const handleMouseUp = () => { isDragging.current = false; };
    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
    };
  }, []);

  /* ── Render ── */
  if (!rendered) return null;

  return (
    <>
      {/* ── Backdrop（全屏时不需要） ── */}
      {!maximized && (
        <div
          aria-hidden="true"
          className={`fixed inset-0 bg-ink/5 backdrop-blur-[1px] transition-opacity duration-500 motion-reduce:transition-none z-30 pointer-events-auto ${visible ? "opacity-100" : "opacity-0"}`}
          onClick={onClose}
        />
      )}

      {/* ── Drag handle（全屏时不显示） ── */}
      {!maximized && (
        <div
          className="fixed top-0 w-[5px] h-screen z-50 group cursor-col-resize pointer-events-auto"
          style={{ left: `calc(100% - ${panelWidth}px - 2px)` } as React.CSSProperties}
          onMouseDown={handleDragStart}
        >
          <div className="absolute inset-0 bg-gradient-to-r from-transparent via-blue/20 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-300" />
          <div className="absolute left-1/2 -translate-x-1/2 top-0 w-[3px] h-full bg-transparent group-hover:bg-blue/30 group-active:bg-blue/40 transition-all duration-200" />
          <div className="absolute top-1/2 -translate-y-1/2 left-1/2 -translate-x-1/2 w-1.5 h-8 rounded-full bg-blue/10 group-hover:bg-blue/30 transition-all duration-300" />
        </div>
      )}

      {/* ── Panel ── */}
      <div
        inert={!visible}
        aria-hidden={!visible}
        className={`fixed right-0 top-0 h-screen bg-canvas flex flex-col pointer-events-auto z-40 ${
          maximized ? "" : "border-l border-hairline shadow-[-8px_0_40px_rgba(0,0,0,0.08)]"
        }`}
        style={{
          width: maximized ? "100vw" : panelWidth,
          transform: visible ? "translateX(0)" : "translateX(100%)",
          opacity: visible ? 1 : 0,
          transition: reduceMotion ? "none" : `width 260ms ${PANEL_EASING}, transform ${PANEL_DURATION}ms ${PANEL_EASING}, opacity ${PANEL_DURATION}ms ${PANEL_EASING}`,
        }}
      >
        <div
          className="flex-1 flex flex-col min-h-0"
          style={{
            paddingRight: maximized ? 320 : 30,
            transition: reduceMotion ? "none" : `transform ${PANEL_DURATION - 100}ms ${PANEL_EASING} ${visible ? "80ms" : "0ms"}, opacity ${PANEL_DURATION - 100}ms ${PANEL_EASING} ${visible ? "80ms" : "0ms"}, padding-right 220ms ease`,
            transform: visible ? "scale(1)" : "scale(0.97)",
            opacity: visible ? 1 : 0,
          }}
        >
          {/* ─── Header ─── */}
          <div className={`flex items-center justify-between border-b border-hairline shrink-0 ${maximized ? "mx-auto w-full max-w-[1120px] px-8 py-4" : "px-6 py-4"}`}>
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-semibold text-ink truncate">{step.title}</h3>
              <p className="text-xs text-muted mt-0.5 truncate flex items-center gap-2">
                <span>{skillName}</span>
                <span className="text-xs bg-blue-light/50 text-blue rounded-full px-2 py-0.5">{requiredLevel}</span>
                {step.estimated_hours > 0 && <span className="text-muted">预估 {step.estimated_hours}h</span>}
              </p>
            </div>
            <button
              onClick={() => setMaximized((v) => !v)}
              aria-label={maximized ? "还原面板大小" : "放大到全屏"}
              aria-pressed={maximized}
              className="ml-2 w-7 h-7 flex items-center justify-center rounded-full text-muted hover:text-ink hover:bg-surface transition-colors shrink-0"
              title={maximized ? "还原（Esc 也退出全屏）" : "放大到全屏"}
            >
              {maximized ? (
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M9 9V4.5M9 9H4.5M15 9h4.5M15 9V4.5M9 15v4.5M9 15H4.5M15 15h4.5M15 15v4.5" />
                </svg>
              ) : (
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 9V4.5H9M15 4.5h4.5V9M19.5 15v4.5H15M9 19.5H4.5V15" />
                </svg>
              )}
            </button>
            <button
              onClick={() => void goFeynman()}
              disabled={feynmanJumping}
              aria-label="去费曼房间讲一遍"
              className="ml-1 w-7 h-7 flex items-center justify-center rounded-full text-muted hover:text-blue hover:bg-surface transition-colors shrink-0 disabled:opacity-50"
              title="去费曼房间讲一遍（可返回本单元）"
            >
              <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M22 10 12 5 2 10l10 5 10-5Z" />
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 12v5c0 1.5 2.7 3 6 3s6-1.5 6-3v-5" />
              </svg>
            </button>
            <button
              onClick={() => setShowFloatingNote((v) => !v)}
              aria-label="随手记"
              aria-expanded={showFloatingNote}
              className={`ml-1 w-7 h-7 flex items-center justify-center rounded-full transition-colors shrink-0 ${showFloatingNote ? "bg-blue-light/50 text-blue" : "text-muted hover:text-ink hover:bg-surface"}`}
              title="随手记"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
              </svg>
            </button>
            <button
              onClick={onClose}
              aria-label="关闭学习面板"
              className="ml-1 w-7 h-7 flex items-center justify-center rounded-full text-muted hover:text-ink hover:bg-surface transition-colors shrink-0"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          {/* ─── Scrollable ─── */}
          <div className={`flex-1 overflow-y-auto space-y-6 ${maximized ? "mx-auto w-full max-w-[1120px] px-8 py-5" : "px-6 py-5"}`}>
            {/* Step description */}
            {step.description && (
              <p className="text-sm text-slate leading-relaxed border-l-2 border-blue/20 pl-3 italic">
                {step.description}
              </p>
            )}

            {/* ══════ AI 学习内容（可收起：答题/记笔记时可折叠，把版面让给下面的查漏补缺） ══════ */}
            <details open>
              <summary className="text-xs font-semibold text-muted uppercase tracking-wider mb-3 cursor-pointer select-none">学习内容</summary>

              {explanationLoading && (
                <div className="bg-surface/50 rounded-lg border border-hairline p-5 space-y-2.5">
                  <div className="animate-pulse space-y-2.5">
                    <div className="h-3 bg-muted/20 rounded w-3/4" />
                    <div className="h-3 bg-muted/20 rounded w-1/2" />
                    <div className="h-3 bg-muted/20 rounded w-5/6" />
                  </div>
                  <p className="text-xs text-muted flex items-center gap-1.5">
                    <span className="inline-block w-1.5 h-1.5 bg-blue rounded-full animate-pulse" />
                    AI 正在生成（通常 1 分钟左右）· <ElapsedTime startedAt={explanationStartedAt} /> · 可收起面板后台等待，完成后自动显示
                  </p>
                </div>
              )}

              {explanationError && (
                <AIErrorBox message={explanationError} onRetry={fetchExplanation} />
              )}

              {!explanationLoading && explanation && (
                <>
                  <div className="flex justify-end mb-1">
                    <button
                      onClick={handleRegenerateExplanation}
                      className="text-xs bg-transparent text-charcoal border border-hairline rounded-full px-3 py-1 hover:bg-surface transition-colors"
                    >
                      ↻ 重新生成
                    </button>
                  </div>
                  <div className="bg-canvas border border-hairline rounded-lg px-5 py-4 text-sm leading-relaxed">
                    <HighlightableMarkdown
                      contentKey={contentHighlightKey(skillId, step.stepNumber)}
                      markdown={explanationMarkdown}
                      onAsk={(sel) =>
                        setAskReq({ seq: Date.now(), anchor: { contentKey: mainContentKey, text: sel.text, start: sel.start, end: sel.end } })}
                      noteAnchors={mainNoteAnchors}
                      onNoteClick={(id) => setNoteStack([id])}
                    />
                  </div>

                  {/* Extracted links */}
                  {links.length > 0 && (
                    <div className="mt-3 bg-canvas border border-hairline rounded-lg px-4 py-3">
                      <p className="text-xs font-medium text-muted mb-2">📎 推荐资源</p>
                      <div className="space-y-1.5">
                        {links.map((link, i) => {
                          const isAdded = addedLinks.has(link.url);
                          return (
                            <div key={i} className="flex items-center gap-2 text-xs">
                              <a
                                href={link.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="text-blue underline hover:text-blue/80 truncate min-w-0 flex-1 cursor-pointer"
                              >
                                {link.text}
                              </a>
                              <button
                                onClick={() => handleAddLink(link.text, link.url)}
                                className={`shrink-0 font-medium ${isAdded ? "text-green" : "text-blue hover:text-blue/80"}`}
                              >
                                {isAdded ? "✓ 已添加" : "+ 添加"}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              )}

              {!explanationLoading && !explanationError && !explanation && (
                <div className="bg-surface/50 rounded-lg border border-hairline px-4 py-6 text-sm text-muted text-center">AI 正在思考...</div>
              )}
            </details>

            {/* ══════ Topic shortcuts（图谱子点 / AI 关键词 / 用户自加） ══════ */}
            <section>
              <h4 className="text-xs font-semibold text-muted uppercase tracking-wider mb-3">想深入了解哪个知识点？</h4>
              <div className="flex flex-wrap items-center gap-2">
                {allTopicEntries.map(({ title: t, nodeId, selfAdded }, i) => {
                  const cached = !!topicAnswers[t] && topicAnswers[t] !== TOPIC_UNAVAILABLE;
                  const loading = !!topicLoading[t];
                  return (
                    <div key={`${t}-${i}`} className="inline-flex items-stretch">
                      <button
                        onClick={() => {
                          if (toggleTopic(activeTopic, t) === null) {
                            setActiveTopic(null);
                            try { localStorage.removeItem(aKey); } catch { /* ignore */ }
                          } else {
                            askTopic(t, nodeId, selfAdded);
                          }
                        }}
                        className={`text-xs px-3 py-1.5 font-medium transition-all border flex items-center gap-1 ${
                          selfAdded ? "rounded-l-full border-r-0" : "rounded-full"
                        } ${
                          activeTopic === t
                            ? "bg-blue text-white border-blue"
                            : cached
                            ? "bg-green-light/30 text-green border-green/20"
                            : "bg-canvas text-slate border-hairline hover:border-blue hover:text-blue"
                        }`}
                      >
                        {loading && (
                          <svg className="w-3 h-3 animate-spin" viewBox="0 0 24 24" fill="none">
                            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                          </svg>
                        )}
                        {t}
                        {selfAdded && (
                          <span className="rounded-full border border-current px-1 text-[9px] opacity-60">自加</span>
                        )}
                        {cached && !loading && <span className="opacity-60">✓</span>}
                      </button>
                      {selfAdded && (
                        <button
                          onClick={() => saveUserTopics(userTopics.filter((x) => x !== t))}
                          title="移除这个自加主题"
                          className="rounded-r-full border border-hairline px-2 text-xs text-muted hover:text-red"
                        >
                          ×
                        </button>
                      )}
                    </div>
                  );
                })}
                {!addingTopic ? (
                  <button
                    onClick={() => {
                      setAddingTopic(true);
                      setNewTopic("");
                      requestAnimationFrame(() => newTopicRef.current?.focus());
                    }}
                    className="text-xs rounded-full px-3 py-1.5 border border-dashed border-hairline text-muted hover:border-blue hover:text-blue"
                  >
                    + 自加主题
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1.5">
                    <input
                      ref={newTopicRef}
                      value={newTopic}
                      maxLength={40}
                      onChange={(e) => setNewTopic(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") { e.preventDefault(); addUserTopic(); }
                        if (e.key === "Escape") { setAddingTopic(false); setNewTopic(""); }
                      }}
                      placeholder="输入知识点，如 LLM wiki"
                      className="w-44 rounded-full border border-hairline px-3 py-1.5 text-xs outline-none focus:border-blue"
                    />
                    <button onClick={addUserTopic} className="text-xs font-medium text-blue">添加</button>
                    <button onClick={() => { setAddingTopic(false); setNewTopic(""); }} className="text-xs text-muted">×</button>
                  </span>
                )}
              </div>

                {activeTopic && (
                  <div ref={activeTopicRef} className="mt-3 scroll-mt-4 bg-canvas border border-blue/20 rounded-lg px-4 py-3">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-semibold text-blue">{activeTopic}</span>
                      <button
                        onClick={() => { if (onAddResource) onAddResource(activeTopic, activeTopicLink); }}
                        title={activeTopicLink ? "添加为资源（附讲解中的引用链接）" : "该讲解暂无引用链接，仅记录标题"}
                        className="text-xs text-blue hover:text-blue/80 font-medium"
                      >
                        + 添加为资源
                      </button>
                    </div>
                    {topicLoading[activeTopic] && !topicAnswers[activeTopic] ? (
                      <div className="animate-pulse space-y-1.5">
                        <div className="h-3 bg-muted/20 rounded w-5/6" />
                        <div className="h-3 bg-muted/20 rounded w-2/3" />
                      </div>
                    ) : topicAnswers[activeTopic] === TOPIC_UNAVAILABLE ? (
                      <div className="flex flex-col items-center gap-2 py-3">
                        <p className="text-sm text-red">{topicAnswers[activeTopic]}</p>
                        <button
                          onClick={() => {
                            setTopicAnswers((prev) => ({ ...prev, [activeTopic]: "" }));
                            askTopic(activeTopic);
                          }}
                          className="text-xs bg-red/10 text-red rounded-full px-3 py-1 hover:bg-red/20 transition-colors font-medium"
                        >
                          重新生成
                        </button>
                      </div>
                    ) : topicAnswers[activeTopic] ? (
                      <>
                        <div className="flex justify-end mb-1">
                          <button
                            onClick={() => {
                              void cacheDel(topicCacheKey(skillId, step.stepNumber, activeTopic));
                              setTopicAnswers((prev) => ({ ...prev, [activeTopic]: "" }));
                              askTopic(activeTopic);
                            }}
                            className="text-xs bg-transparent text-charcoal border border-hairline rounded-full px-3 py-1 hover:bg-surface transition-colors"
                          >
                            ↻ 重新生成
                          </button>
                        </div>
                        <div className="text-sm text-charcoal leading-relaxed">
                          <HighlightableMarkdown
                            contentKey={contentHighlightKey(skillId, step.stepNumber, activeTopic)}
                            markdown={appendResources(topicAnswers[activeTopic], topicResources[activeTopic] || "")}
                            onAsk={(sel) =>
                              setAskReq({ seq: Date.now(), anchor: { contentKey: contentHighlightKey(skillId, step.stepNumber, activeTopic), text: sel.text, start: sel.start, end: sel.end } })}
                            noteAnchors={topicNoteAnchors}
                            onNoteClick={(id) => setNoteStack([id])}
                          />
                        </div>
                        {(() => {
                          const tl = extractLinks(
                            appendResources(topicAnswers[activeTopic], topicResources[activeTopic] || "")
                          );
                          if (tl.length === 0) return null;
                          return (
                            <div className="mt-2 pt-2 border-t border-hairline space-y-1">
                              {tl.filter((l) => !addedLinks.has(l.url)).map((link, li) => (
                                <div key={li} className="flex items-center gap-2 text-xs">
                                  <a
                                    href={link.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    onClick={(e) => e.stopPropagation()}
                                    className="text-blue underline hover:text-blue/80 truncate min-w-0 flex-1 cursor-pointer"
                                  >
                                    {link.text}
                                  </a>
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleAddLink(link.text, link.url);
                                    }}
                                    className="shrink-0 text-blue hover:text-blue/80 font-medium"
                                  >
                                    + 添加资源
                                  </button>
                                </div>
                              ))}
                            </div>
                          );
                        })()}
                      </>
                    ) : null}
                  </div>
                )}
              </section>

            {/* ══════ 查漏补缺（原「学习摘录」）：答引导问题就是自查 —— 说不上来的自然是没学会的 ══════ */}
            <section>
              <h4 className="text-xs font-semibold text-muted uppercase tracking-wider mb-3">查漏补缺</h4>
              {promptsLoading ? (
                <div className="space-y-3 animate-pulse">
                  {[1, 2, 3].map((i) => (
                    <div key={i} className="space-y-1">
                      <div className="h-3 bg-muted/20 rounded w-5/6" />
                      <div className="h-6 bg-muted/10 rounded w-full" />
                    </div>
                  ))}
                </div>
              ) : prompts.length === 0 ? (
                <p className="text-xs text-muted italic">正在生成引导问题...</p>
              ) : (
                <div className="flex min-h-[220px]">
                  <div className="w-[35%] border-r border-hairline p-4 flex flex-col gap-3">
                    {prompts.map((q, idx) => (
                      <div key={idx} className="space-y-1">
                        <label className="text-xs text-slate font-medium leading-snug block">{q}</label>
                        <div className="border-b border-hairline focus-within:border-blue transition-colors">
                          <AutoGrowTextarea
                            value={cornell.cues[idx] || ""}
                            onChange={(e) => setCueAnswer(idx, e.target.value)}
                            placeholder="写下你的理解..."
                            rows={1}
                            className="w-full py-1.5 text-sm text-charcoal bg-transparent outline-none placeholder:text-muted/50 resize-none overflow-hidden"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                  <div className="flex-1 p-4 flex flex-col min-h-0">
                    <label className="text-xs text-slate font-medium mb-2 block shrink-0">笔记栏</label>
                    <AutoGrowTextarea
                      value={cornell.notes}
                      onChange={(e) => setCornell((prev) => ({ ...prev, notes: e.target.value }))}
                      placeholder="在此记录详细笔记、摘抄要点、写下你的理解和关联..."
                      className="w-full min-h-[180px] text-sm text-charcoal leading-relaxed bg-transparent border-none outline-none placeholder:text-muted/40 resize-none overflow-hidden"
                    />
                  </div>
                </div>
              )}

              <div className="border-t border-hairline px-4 py-3">
                <label className="text-xs text-slate font-medium mb-1.5 block">总结输出栏</label>
                <textarea
                  value={cornell.summary}
                  onChange={(e) => setCornell((prev) => ({ ...prev, summary: e.target.value }))}
                  placeholder="一句话总结本节内容、行动项、待深入的知识点..."
                  rows={2}
                  className="w-full resize-y text-sm text-charcoal leading-relaxed bg-transparent border-none outline-none placeholder:text-muted/40 max-h-[200px] overflow-y-auto"
                />
              </div>

              <div className="mt-3">
                <p className="text-xs text-muted/60">
                  ✎ 笔记已自动保存
                  {cornell.cues.some((c) => c?.trim()) && ` · 线索 ${cornell.cues.filter((c) => c?.trim()).length} 条`}
                  {cornell.notes.trim() && ` · 笔记 ${cornell.notes.length} 字`}
                  {cornell.summary.trim() && ` · 总结 ${cornell.summary.length} 字`}
                </p>
              </div>
            </section>
          </div>
        </div>
      </div>

      {/* 标注式提问：右侧便签栏（划词挂便签 + 自由提问置顶，跟随当前内容块） */}
      {visible && (
        <AnnotationRail
          skillId={skillId}
          unitKey={unitKey}
          contentKeys={railKeys}
          parentId={activeNoteId}
          maximized={maximized}
          panelWidth={panelWidth}
          askReq={askReq}
          onAskConsumed={() => setAskReq(null)}
          onOpen={(id) => {
            if (noteStack.length === 0) setLineageEntryDepth(null);
            setNoteStack((s) => [...s, id]);
            onNoteChange?.(id);
          }}
          onOpenLineage={() => setShowLineage(true)}
          onOpenToc={() => setShowToc(true)}
          openSignal={chatSignal}
        />
      )}

      {/* 便签嵌套页：便签问答当正文，可再划词问子便签；返回回到上一层 */}
      {visible && activeNoteId && (
        <NotePage
          noteId={activeNoteId}
          skillId={skillId}
          unitKey={unitKey}
          maximized={maximized}
          panelWidth={panelWidth}
          railWidth={maximized ? 320 : 30}
          onBack={() => {
            if (lineageEntryDepth !== null && noteStack.length <= lineageEntryDepth) {
              setLineageEntryDepth(null);
              setNoteStack([]);
              setShowLineage(true);
              onNoteChange?.(null);
              return;
            }
            const id = activeNoteId;
            const next = noteStack.slice(0, -1);
            setNoteStack(next);
            onNoteChange?.(next.length ? next[next.length - 1] : null);
            requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById(`note-open-${id}`)?.focus()));
          }}
          onSelect={(anchor) => setAskReq({ seq: Date.now(), anchor })}
        />
      )}

      {/* 追溯链条独立页：整棵便签树，点节点跳进该便签讲解页 */}
      {visible && showLineage && (
        <LineagePage
          skillId={skillId}
          unitKey={unitKey}
          maximized={maximized}
          panelWidth={panelWidth}
          railWidth={maximized ? 320 : 30}
          activeNoteId={activeNoteId}
          onOpen={(path) => {
            setNoteStack(path);
            setShowLineage(false);
            setLineageEntryDepth(path.length);
            onNoteChange?.(path[path.length - 1] ?? null);
          }}
          onClose={() => {
            setShowLineage(false);
            setLineageEntryDepth(null);
            requestAnimationFrame(() => document.getElementById("rail-lineage-btn")?.focus());
          }}
        />
      )}

      {/* 目录抽屉：本单元顶层主题快速切换 */}
      {visible && showToc && (
        <NoteTocDrawer
          skillId={skillId}
          unitKey={unitKey}
          onOpen={(path) => {
            setNoteStack(path);
            setShowToc(false);
            setLineageEntryDepth(null);
            onNoteChange?.(path[path.length - 1] ?? null);
          }}
          onClose={() => setShowToc(false)}
        />
      )}

      {showFloatingNote && (
        <FloatingNote
          initialText={sticky}
          onSave={setSticky}
          posKey={stickyPosKey}
          onClose={() => setShowFloatingNote(false)}
        />
      )}
    </>
  );
}
