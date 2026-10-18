import { Fragment, useEffect, useState, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useSkillStore } from "@core/stores/skillStore";
import { useQuizStore } from "@core/stores/quizStore";
import ConfirmDialog from "@web/components/ConfirmDialog";
import LearningPanel from "@web/components/LearningPanel";
import KnowledgeGraph from "@web/components/KnowledgeGraph";
import ScoreMap from "@web/components/ScoreMap";
import SkillStatusChip from "@web/components/SkillStatusChip";
import { GridIcon } from "@web/components/EmptyIcons";
import { api } from "@core/api/client";
import { findNodes, unitKeyOf, type Skill, type GraphNode } from "@core/models/skill";
import type { Question } from "@core/models/quiz";
import { exportQuestionsToPDF } from "@core/services/pdfService";
import { calculateAllStepScores, calculateStepScore, findCornell } from "@core/services/scoring";
import AIErrorBox from "@web/components/AIErrorBox";
import ElapsedTime from "@web/components/ElapsedTime";
import LoadingDots from "@web/components/LoadingDots";
import { isUnavailable, hasUnavailableField } from "@core/services/aiDegrade";
import { cacheGetJSON, topicsCacheKey } from "@core/services/localCache";
import { useEntrance, entrance } from "@web/hooks/useEntrance";

function EditSkillModal({
  skill,
  onClose,
  onSave,
  categories,
}: {
  skill: Skill;
  onClose: () => void;
  onSave: (data: { name: string; category: string; proficiency: number | null; notes: string }) => Promise<void>;
  categories: string[];
}) {
  const [name, setName] = useState(skill.name);
  const [category, setCategory] = useState(skill.category);
  const [proficiency, setProficiency] = useState(skill.proficiency);
  const [notes, setNotes] = useState(skill.notes);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[oklch(12%_0.008_250)]/40" onClick={onClose}>
      <div className="bg-canvas rounded-xl border border-hairline p-6 w-full max-w-md shadow-lg" onClick={(e) => e.stopPropagation()}>
        <h3 className="font-semibold text-base text-ink mb-4">编辑技能</h3>
        <div className="space-y-3">
          <div>
            <label className="text-xs text-muted block mb-1">技能名称</label>
            <input value={name} onChange={(e) => setName(e.target.value)} className="w-full border border-hairline rounded-lg px-3 py-2 text-sm outline-none focus:border-blue" />
          </div>
          <div>
            <label className="text-xs text-muted block mb-1">分类</label>
            <select value={category} onChange={(e) => setCategory(e.target.value)} className="w-full border border-hairline rounded-lg px-3 py-2 text-sm outline-none focus:border-blue bg-canvas">
              {categories.map((c) => (<option key={c} value={c}>{c}</option>))}
            </select>
          </div>
          <div>
            <label className="text-xs text-muted block mb-1">自评熟练度</label>
            <div className="flex items-center gap-3">
              <input type="range" min={0} max={100} value={proficiency ?? 0} onChange={(e) => setProficiency(Number(e.target.value))} className="flex-1" />
              <span className="text-xs text-muted w-12 text-right">{proficiency === null ? "未验证" : `${proficiency}%`}</span>
            </div>
          </div>
          <div>
            <label className="text-xs text-muted block mb-1">备注</label>
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full border border-hairline rounded-lg px-3 py-2 text-sm outline-none focus:border-blue resize-none" rows={3} />
          </div>
        </div>
        <div className="flex justify-end gap-2 mt-5">
          <button onClick={onClose} className="bg-transparent text-ink border border-hairline rounded-full px-4 py-2 text-sm font-medium hover:bg-surface transition-colors">取消</button>
          <button onClick={() => onSave({ name, category, proficiency, notes })} className="bg-blue text-white rounded-full px-4 py-2 text-sm font-medium hover:bg-blue/90 transition-colors">保存</button>
        </div>
      </div>
    </div>
  );
}

/* ── 卡片上的三个小组件。必须定义在 SkillLibrary() 外面 ──
   写在组件体内的话，父级每次重渲染都会生成新的函数对象 = 新的组件类型，
   React 把整张网格卸载重挂 —— 卡片的入场动画（opacity:0 → fade-in）跟着重播，
   看起来「整页在刷新」。实测触发：康奈尔笔记打字 → 400ms 自动保存 → store set。 */
function getProficiencyColor(value: number | null) {
  if (value === null) return "bg-surface text-muted";
  if (value >= 80) return "bg-green text-green";
  if (value >= 60) return "bg-blue text-blue";
  if (value >= 40) return "bg-amber text-amber";
  return "bg-surface text-muted";
}

/* ── Animated counter ── */
function AnimatedProficiency({ value }: { value: number }) {
  const [display, setDisplay] = useState(value);
  const prevRef = useRef(value);

  useEffect(() => {
    const from = prevRef.current;
    const to = value;
    if (from === to) { setDisplay(to); return; }

    const duration = 600;
    const start = performance.now();

    const tick = (now: number) => {
      const elapsed = now - start;
      const progress = Math.min(elapsed / duration, 1);
      // Ease-out cubic
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplay(Math.round(from + (to - from) * eased));
      if (progress < 1) requestAnimationFrame(tick);
    };

    prevRef.current = to;
    requestAnimationFrame(tick);
  }, [value]);

  return <span>{display}</span>;
}

/* ── Isolated slider component to prevent table re-render on drag ── */
function ProficiencySlider({ skill: sk }: { skill: Skill }) {
  const [val, setVal] = useState<number | null>(sk.proficiency);
  useEffect(() => setVal(sk.proficiency), [sk.proficiency]);

  const commit = async () => {
    if (val === null) return; // 没拖过就不写，别把「未验证」变成一个数字
    try {
      await api.put(`/api/skills/${sk.id}`, { proficiency: val });
      const { skills } = useSkillStore.getState();
      useSkillStore.setState({ skills: skills.map((s) => s.id === sk.id ? { ...s, proficiency: val } : s) });
    } catch {}
  };

  return (
    <div className="flex items-center gap-3 max-w-[180px]" onClick={(e) => e.stopPropagation()}>
      <input
        type="range" min={0} max={100}
        value={val ?? 0}
        title={val === null ? "拖动即表示自评（未经验证，只是你的预测）" : "自评熟练度（未经验证）"}
        onChange={(e) => setVal(Number(e.target.value))}
        onMouseUp={commit}
        onTouchEnd={commit}
        className="flex-1"
      />
      {val === null
        ? <span className="text-xs font-medium text-muted whitespace-nowrap">未验证</span>
        : (
          <span className={`text-xs font-medium ${getProficiencyColor(val).split(" ")[1]}`}>
            <AnimatedProficiency value={val} />%
          </span>
        )}
    </div>
  );
}

/* ── 技能卡片：回答三件事 —— 图谱长全了没 / 哪块虚 / 要练几步 ── */
function SkillCard({ skill, expanded, delay, generatingGraph, assessing, assessError, onToggle, onGenerateGraph, onAssess, onEdit, onDelete }: {
  skill: Skill;
  expanded: boolean;
  delay: number;
  generatingGraph: boolean;
  assessing: boolean;
  assessError: string | null;
  onToggle: () => void;
  onGenerateGraph: () => void;
  onAssess: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const navigate = useNavigate();
  const catStyle =
    skill.category === "前端" ? "bg-blue-light text-blue" :
    skill.category === "后端" ? "bg-green/10 text-green" :
    skill.category === "数据库" ? "bg-amber/10 text-amber" :
    "bg-surface text-slate";
  const summary = skill.graph_summary ?? null;
  const pct = summary?.total ? Math.round((summary.tested / summary.total) * 100) : null;

  return (
    <div
      onClick={onToggle}
      data-testid="skill-card"
      style={{ opacity: 0, animation: `fade-in 0.3s ease-out ${0.12 + 0.04 * delay}s forwards` }}
      className={`bg-canvas rounded-xl border p-5 cursor-pointer transition-colors ${
        expanded ? "border-blue/40" : "border-hairline hover:border-blue/30"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-semibold text-ink truncate">{skill.name}</h3>
          <div className="flex items-center gap-2 mt-1">
            {skill.category && (
              <span className={`text-[11px] rounded-full px-2 py-0.5 font-medium ${catStyle}`}>{skill.category}</span>
            )}
            {skill.source && <span className="text-[11px] text-muted">{skill.source}</span>}
          </div>
        </div>
        <SkillStatusChip summary={skill.graph_summary} />
      </div>

      {/* 图谱覆盖率（设计 4.1）：覆盖率衡量「测没测过」，和有假分数的嫌疑对冲（结论 15）。
          数字来自列表接口现算的 graph_summary —— 展开才 GET /graph，卡片正面等不起 */}
      <div className="mt-4">
        <div className="flex items-center gap-2">
          <span className="flex-1 h-1.5 rounded-full bg-surface overflow-hidden">
            <span className="block h-full rounded-full bg-blue transition-all duration-500" style={{ width: `${pct ?? 0}%` }} />
          </span>
          <span className="text-xs font-semibold text-slate tabular-nums w-9 text-right">
            {pct === null ? "—" : `${pct}%`}
          </span>
        </div>
        <div className="text-[11px] text-muted mt-1.5">
          {summary
            ? `图谱覆盖率 · ${summary.total} 个可测知识点里测了 ${summary.tested} 个`
            : skill.has_graph ? "图谱覆盖率 · 加载中…" : "还没生成图谱"}
        </div>
        {summary && (
          <div className="text-[11px] text-muted mt-0.5">
            {summary.total} 个知识点 · {summary.units} 个学习单元
            {summary.lowest && (
              <> · 最低的一块：<span className="text-slate">{summary.lowest.title} {summary.lowest.score}</span></>
            )}
          </div>
        )}
      </div>

      <p className="text-xs text-slate mt-3 leading-relaxed line-clamp-2">{skill.notes || "—"}</p>

      <div className="flex items-center gap-3 mt-3" onClick={(e) => e.stopPropagation()}>
        {/* 已生成就不给重新生成：节点 id 是分数落点和笔记归属的锚，重生成会把它们全冲掉 */}
        {!skill.has_graph && (
          <button
            onClick={onGenerateGraph}
            disabled={generatingGraph}
            title="AI 按技能备注生成知识图谱，再据此切分成学习单元"
            className="bg-blue text-white rounded-full px-3.5 py-1.5 text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {generatingGraph ? "生成中…" : "生成图谱"}
          </button>
        )}
        {/* 初测只对有图谱的技能开放：单元分要落回图谱顶层节点，没图谱无处可落 */}
        {skill.has_graph && (
          <button
            onClick={onAssess}
            disabled={assessing}
            title="12 道选择题快速摸底，约 10 分钟，按图谱单元出分"
            className="bg-blue text-white rounded-full px-3.5 py-1.5 text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {assessing ? "出题中…" : "初测"}
          </button>
        )}
        <button
          onClick={() => navigate(`/skills/${skill.id}`)}
          className="bg-blue-light text-blue rounded-full px-3.5 py-1.5 text-xs font-semibold hover:bg-blue-light/70 transition-colors"
        >
          打开工作台
        </button>
        <button onClick={onEdit} className="text-xs text-slate hover:text-blue transition-colors">编辑</button>
        <button onClick={onDelete} className="text-xs text-red/60 hover:text-red transition-colors ml-auto">删除</button>
      </div>
      {assessError && <p className="text-[11px] text-red mt-2">{assessError}</p>}
    </div>
  );
}

export default function SkillLibrary() {
  const navigate = useNavigate();
  const { skills, resources, questions, learningPlan, learningPlanSkillId, loadingPlan, planStartedAt, loading, error, fetchSkills, addSkill, updateSkill, deleteSkill, fetchResources, addResource, updateResource, deleteResource, fetchQuestions, addQuestion, updateQuestion, deleteQuestion, fetchLearningPlan, generateLearningPlan, knowledgeGraph, graphSkillId, fetchGraph, generateGraph, notes, fetchNotes, fetchProgress, setUnitProgress } = useSkillStore();
  const [activeCategory, setActiveCategory] = useState("全部");
  const [showForm, setShowForm] = useState(false);
  const [editingSkill, setEditingSkill] = useState<Skill | null>(null);
  const [expandedSkill, setExpandedSkill] = useState<number | null>(null);
  // 正在生成图谱的技能 id。store 的 loadingGraph 是全局的，卡片需要知道是不是「自己」在转
  const [graphFor, setGraphFor] = useState<number | null>(null);
  const [assessFor, setAssessFor] = useState<number | null>(null);
  const [assessErr, setAssessErr] = useState<{ id: number; msg: string } | null>(null);
  // 图谱区的两种读法：掌握度 = 分数地图（带分带档），结构 = 网状图（只画结构，不带分）
  const [graphView, setGraphView] = useState<"mastery" | "structure">("mastery");
  // 正在出题的单元（key = skillId-step）与它的错误；按 key 显示，不然每张步骤卡都会挂同一条错误
  const [quizBusy, setQuizBusy] = useState<string | null>(null);
  const [quizErr, setQuizErr] = useState<{ key: string; msg: string } | null>(null);
  // 新建时不带 proficiency：没自评过就存 NULL，用一个预填的 50 冒充自评是假数据
  const [formData, setFormData] = useState({ name: "", category: "前端", notes: "" });
  const [formError, setFormError] = useState("");
  const [newResource, setNewResource] = useState({ title: "", url: "", type: "article" });
  const [editingResourceId, setEditingResourceId] = useState<number | null>(null);
  const [editResourceData, setEditResourceData] = useState({ title: "", url: "", type: "", completed: false });
  const [newQuestion, setNewQuestion] = useState({ question: "", answer: "", difficulty: "medium" });
  const [editingQuestionId, setEditingQuestionId] = useState<number | null>(null);
  const [editQuestionData, setEditQuestionData] = useState({ question: "", answer: "", difficulty: "medium" });
  const [deleteSkillTarget, setDeleteSkillTarget] = useState<number | null>(null);
  const [quizQs, setQuizQs] = useState<Record<number, Question[]>>({});
  const [deleteResourceTarget, setDeleteResourceTarget] = useState<{ skillId: number; id: number; title: string } | null>(null);
  const [deleteQuestionTarget, setDeleteQuestionTarget] = useState<{ skillId: number; id: number; question: string } | null>(null);
  // 学习计划的现状描述 / 掌握程度按技能隔离，避免跨技能残留
  const [learningPlanLevel, setLearningPlanLevel] = useState<Record<number, string>>({});
  const [priorUnderstanding, setPriorUnderstanding] = useState<Record<number, string>>({});
  const [learningPanel, setLearningPanel] = useState<{
    open: boolean;
    skillId: number;
    skillName: string;
    step: { title: string; description: string; topics: string[]; stepNumber: number; estimated_hours: number; type?: string; nodeIds?: string[] };
    requiredLevel: string;
    /** 本单元分到的图谱块，从展开技能时拉到的树里切出来 */
    block: GraphNode[];
  } | null>(null);
  const [completedSteps, setCompletedSteps] = useState<Record<number, Record<number, boolean>>>({});
  const [stepKeywords, setStepKeywords] = useState<Record<string, string[]>>({});
  const [stepScores, setStepScores] = useState<Record<number, Record<number, number>>>({});
  const [refreshKey, setRefreshKey] = useState(0);
  const { mounted } = useEntrance();

  useEffect(() => {
    fetchSkills();
  }, []);

  /* Recalculate step scores when learningPlan loads for the expanded skill.
     笔记已搬服务端，分数得等笔记拉回来才能算 */
  useEffect(() => {
    if (!expandedSkill || !learningPlan || !learningPlan.steps.length) return;
    let alive = true;
    (async () => {
      const fetched = await fetchNotes(expandedSkill);
      if (!alive) return; // 展开切到别的技能了，别拿旧结果覆盖
      const result = calculateAllStepScores(fetched, learningPlan.steps);
      const scoresMap: Record<number, number> = {};
      result.stepScores.forEach((s) => { scoresMap[s.step] = s.score; });
      setStepScores((prev) => ({ ...prev, [expandedSkill]: scoresMap }));
    })();
    return () => { alive = false; };
  }, [learningPlan, expandedSkill, fetchNotes]);

  /* 学习步骤完成勾选：服务端按 unit_key 存（和图谱节点同一个锚）。
     浏览器里的老 learning_completed_* 认领一次后删键。 */
  useEffect(() => {
    if (!expandedSkill || !learningPlan || learningPlanSkillId !== expandedSkill) return;
    let alive = true;
    (async () => {
      let units = await fetchProgress(expandedSkill);
      if (!alive) return;
      try {
        const raw = localStorage.getItem(`learning_completed_${expandedSkill}`);
        if (raw) {
          const legacy = JSON.parse(raw) as Record<string, boolean>;
          for (const s of learningPlan.steps) {
            const uk = unitKeyOf(s);
            if (legacy[String(s.step)] && !units.includes(uk)) {
              units = await setUnitProgress(expandedSkill, uk, true);
              if (!alive) return;
            }
          }
          localStorage.removeItem(`learning_completed_${expandedSkill}`);
        }
      } catch { /* 坏格式就扔掉 */ }
      if (!alive) return;
      const map: Record<number, boolean> = {};
      learningPlan.steps.forEach((s) => { map[s.step] = units.includes(unitKeyOf(s)); });
      setCompletedSteps((prev) => ({ ...prev, [expandedSkill]: map }));
    })();
    return () => { alive = false; };
  }, [expandedSkill, learningPlan, learningPlanSkillId, fetchProgress, setUnitProgress]);

  /* 步骤卡上的知识点标签：单元概述生成时缓存在服务端，并行取回来展示 */
  useEffect(() => {
    if (!expandedSkill || !learningPlan || learningPlanSkillId !== expandedSkill) return;
    let alive = true;
    (async () => {
      const entries = await Promise.all(learningPlan.steps.map(async (s) => {
        const kws = await cacheGetJSON<string[]>(topicsCacheKey(expandedSkill, s.step));
        return [`${expandedSkill}-${s.step}`, Array.isArray(kws) ? kws : []] as const;
      }));
      if (!alive) return;
      setStepKeywords((prev) => {
        const next = { ...prev };
        entries.forEach(([k, v]) => { next[k] = v; });
        return next;
      });
    })();
    return () => { alive = false; };
  }, [expandedSkill, learningPlan, learningPlanSkillId]);

  const filteredSkills = activeCategory === "全部"
    ? skills
    : skills.filter((s) => s.category === activeCategory);

  const allCategories = ["全部", ...new Set(skills.map((s) => s.category).filter(Boolean))];

  const handleAdd = async () => {
    // 备注必填：它是出题时唯一的技能语境（见 backend _skill_context）。
    // 空的备注会让「harness」这种歧义名退化成裸名字，AI 只能瞎猜。
    if (!formData.name.trim() || !formData.notes.trim()) return;
    try {
      await addSkill(formData);
      setFormData({ name: "", category: "前端", notes: "" });
      setFormError("");
      setShowForm(false);
    } catch (e) {
      // 409 = 技能库已有同名（后端查重）；不接住的话点「确认添加」会静默无反应
      setFormError((e as Error).message);
    }
  };

  const handleEdit = async (skill: Skill, data: { name: string; category: string; proficiency: number | null; notes: string }) => {
    await updateSkill(skill.id, data);
    setEditingSkill(null);
  };

  const handleProficiencyChange = async (skill: Skill, value: number) => {
    await updateSkill(skill.id, { proficiency: value });
  };

  const isStepCompleted = useCallback((skillId: number, step: number) => {
    return completedSteps[skillId]?.[step] ?? false;
  }, [completedSteps]);

  const getStepScore = useCallback((skillId: number, step: number): number => {
    // 手动标记完成的步骤直接满分
    if (completedSteps[skillId]?.[step]) return 100;
    return stepScores[skillId]?.[step] ?? 0;
  }, [stepScores, completedSteps]);

  const toggleStepComplete = useCallback((skillId: number, step: number) => {
    const isCurrentlyDone = !!completedSteps[skillId]?.[step];
    const newDone = !isCurrentlyDone;

    // 标记完成 → 满分；取消标记 → 重新从笔记算分
    if (newDone) {
      setStepScores((prev) => ({
        ...prev,
        [skillId]: { ...(prev[skillId] || {}), [step]: 100 },
      }));
    } else {
      const stepObj = useSkillStore.getState().learningPlan?.steps.find((s) => s.step === step);
      const cornell = stepObj ? findCornell(notes, unitKeyOf(stepObj)) : null;
      const score = cornell ? calculateStepScore(cornell).score : 0;
      setStepScores((prev) => ({
        ...prev,
        [skillId]: { ...(prev[skillId] || {}), [step]: score },
      }));
    }

    setCompletedSteps((prev) => ({
      ...prev,
      [skillId]: { ...prev[skillId], [step]: newDone },
    }));

    // 勾选状态存服务端：换设备也还在。unit_key 跟笔记同一个归属锚
    const stepObj = useSkillStore.getState().learningPlan?.steps.find((s) => s.step === step);
    const unitKey = stepObj ? unitKeyOf(stepObj) : `step${step}`;
    void setUnitProgress(skillId, unitKey, newDone).then((units) => {
      const plan = useSkillStore.getState().learningPlan;
      if (!plan) return;
      const map: Record<number, boolean> = {};
      plan.steps.forEach((s) => { map[s.step] = units.includes(unitKeyOf(s)); });
      setCompletedSteps((prev) => ({ ...prev, [skillId]: map }));
    }).catch(() => { /* 保存失败保留乐观状态，下次勾选再存 */ });
  }, [completedSteps, setUnitProgress]);

  const handleAddResourceFromTopic = async (skillId: number, title: string, url?: string) => {
    await addResource(skillId, { title, url: url || "", type: "article" });
  };

  const handleExportMarkdown = useCallback(
    (skillId: number, skillName: string) => {
      const plan = learningPlan;
      if (!plan) return;

      const completed = completedSteps[skillId] || {};

      let md = `# 学习计划：${skillName}\n\n`;
      md += `**掌握程度**：${plan.required_level}\n\n`;
      md += `---\n\n`;

      plan.steps.forEach((step) => {
        const done = completed[step.step];
        md += `## 步骤 ${step.step}：${step.title}（${step.estimated_hours}h）\n\n`;
        md += `**状态**：${done ? "✅ 已完成" : "⬜ 未完成"}\n\n`;
        md += `### 学习内容\n${step.description}\n\n`;

        md += `---\n\n`;
      });

      if (plan.milestones.length > 0) {
        md += `## 学习目标\n\n`;
        plan.milestones.forEach((m) => {
          md += `- [ ] ${m}\n`;
        });
        md += "\n";
      }

      // Download .md file
      const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `学习计划_${skillName}.md`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    },
    [learningPlan, completedSteps]
  );

  const toggleExpand = async (skillId: number) => {
    if (expandedSkill === skillId) {
      setExpandedSkill(null);
      return;
    }
    setExpandedSkill(skillId);
    fetchResources(skillId);
    fetchQuestions(skillId);
    fetchLearningPlan(skillId);
    fetchGraph(skillId);
    // 勾选状态等 learningPlan 回来后由上面的 effect 从服务端拉（需要 unit_key 映射）
    // Fetch related quiz questions
    try {
      const { api } = await import("@core/api/client");
      const qs = await api.get<Question[]>(`/api/questions?skill_id=${skillId}`);
      setQuizQs((prev) => ({ ...prev, [skillId]: qs }));
    } catch {
      // ignore
    }
  };

  const handleGenerateGraph = async (skillId: number) => {
    setGraphFor(skillId);
    await generateGraph(skillId);
    setGraphFor(null);
  };

  // 技能初测：后端逐单元出题建场，前端只负责跳过去
  const handleAssess = async (skillId: number) => {
    if (assessFor !== null) return;
    setAssessFor(skillId);
    setAssessErr(null);
    try {
      const { startAssessment } = useQuizStore.getState();
      const res = await startAssessment(skillId);
      navigate(`/quiz/session/${res.session_id}`);
    } catch {
      setAssessErr({ id: skillId, msg: useQuizStore.getState().error || "初测出题失败，请重试" });
    } finally {
      setAssessFor(null);
    }
  };

  // 单元出题（⑥）：把这一块的 node_ids 交给后端，题会挂回块里的节点 ——
  // 答完分数落回图谱，分数地图上这块才亮得起来（不带 node_ids 的题不计分）
  const handleUnitQuiz = async (skillId: number, stepKey: string, nodeIds?: string[]) => {
    if (quizBusy) return;
    setQuizBusy(stepKey);
    setQuizErr(null);
    try {
      const { generateQuestions, createSession } = useQuizStore.getState();
      const qs = await generateQuestions({
        mode: "practice",
        skill_id: skillId,
        node_ids: nodeIds ?? [],
        counts: { single_choice: 5, multi_choice: 2, essay: 1 },
      });
      if (!qs.length) {
        setQuizErr({ key: stepKey, msg: useQuizStore.getState().error || "出题失败，请重试" });
        return;
      }
      const session = await createSession("practice", qs.map((q) => q.id));
      navigate(`/quiz/session/${session.id}`);
    } catch {
      setQuizErr({ key: stepKey, msg: "出题失败，请重试" });
    } finally {
      setQuizBusy(null);
    }
  };

  return (
    <div>
      {/* Header */}
      <div className="flex items-center justify-between mb-6 animate-fade-in">
        <div>
          <h2 className="text-2xl font-bold text-ink">技能库</h2>
          <p className="text-sm text-slate mt-1">管理你的技能，跟踪学习进度</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => navigate("/feynman")}
            className="bg-transparent text-ink border border-hairline rounded-full px-5 py-2 font-medium text-sm hover:bg-surface transition-all active:scale-95"
          >
            费曼复习
          </button>
          <button
            onClick={() => setShowForm(!showForm)}
            className="bg-blue text-white rounded-full px-5 py-2 font-semibold text-sm hover:bg-blue/90 transition-all active:scale-95"
          >
            + 添加技能
          </button>
        </div>
      </div>

      {/* Add form */}
      {showForm && (
        <div className="bg-canvas rounded-xl border border-hairline p-5 mb-6 transition-all duration-200 hover:border-blue/20" style={entrance(mounted, 0.05)}>
          <h3 className="font-semibold text-sm text-ink mb-4">添加技能</h3>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <input
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              placeholder="技能名称"
              className="border border-hairline rounded-lg px-3 py-2 text-sm outline-none focus:border-blue transition-colors"
            />
            <select
              value={formData.category}
              onChange={(e) => setFormData({ ...formData, category: e.target.value })}
              className="border border-hairline rounded-lg px-3 py-2 text-sm outline-none focus:border-blue transition-colors bg-canvas"
            >
              {allCategories.filter((c) => c !== "全部").map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <input
              value={formData.notes}
              onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
              placeholder="备注（必填 · 出题依据）"
              title="写清这个技能具体指什么。出题时只有这段文字会作为技能语境传给 AI，歧义名（如 harness）尤其要写。"
              className="border border-hairline rounded-lg px-3 py-2 text-sm outline-none focus:border-blue transition-colors"
            />
            <button
              onClick={handleAdd}
              disabled={!formData.name.trim() || !formData.notes.trim()}
              className="bg-ink text-white rounded-full px-4 py-2 text-sm font-medium hover:bg-ink/90 transition-colors disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-ink"
            >
              确认添加
            </button>
          </div>
          {formError && (
            <p className="mt-3 text-xs text-red bg-red/5 border border-red/20 rounded-lg px-3 py-2">{formError}</p>
          )}
        </div>
      )}



      {/* Category filter */}
      <div className="flex items-center gap-2 mb-4 flex-wrap" style={entrance(mounted, 0.05)}>
        {allCategories.map((cat, ci) => (
          <button
            key={cat}
            onClick={() => setActiveCategory(cat)}
            className={`px-4 py-1.5 rounded-full text-sm font-medium transition-all active:scale-95 ${
              activeCategory === cat
                ? "bg-ink text-white shadow-sm"
                : "bg-surface text-slate hover:text-ink"
            }`}
            style={{ opacity: 0, animation: `fade-in 0.3s ease-out ${0.1 + 0.05 * ci}s forwards` }}
          >
            {cat}
          </button>
        ))}
      </div>

      {/* Loading */}
      {loading && (
        <div className="flex justify-center py-12">
          <LoadingDots />
        </div>
      )}

      {/* Empty state */}
      {!loading && filteredSkills.length === 0 && (
        <div className="bg-canvas rounded-xl border border-hairline p-12 text-center transition-all duration-300" style={entrance(mounted, 0.15)}>
          <GridIcon className="w-12 h-12 mx-auto mb-4 transition-transform duration-300 hover:scale-110" />
          <h3 className="text-lg font-semibold text-ink mb-2">技能库为空</h3>
          <p className="text-sm text-slate mb-6">
            {activeCategory === "全部"
              ? "添加技能或通过 JD 分析导入技能"
              : `暂无 ${activeCategory} 分类的技能`}
          </p>
          {activeCategory === "全部" && (
            <button
              onClick={() => setShowForm(true)}
              className="bg-blue text-white rounded-full px-5 py-2 font-semibold text-sm hover:bg-blue/90 transition-all active:scale-95"
            >
              添加技能
            </button>
          )}
        </div>
      )}

      {/* 技能卡片列表 */}
      {!loading && filteredSkills.length > 0 && (
        <div style={entrance(mounted, 0.1)}>
          {/* grid-flow-row-dense：详情是整宽的一条，紧跟被点的卡片后面；不 dense 的话
              被点那张之后的卡片会被挤下去、同排留个空洞 */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 grid-flow-row-dense">
            {filteredSkills.map((skill, si) => (
              <Fragment key={skill.id}>
              <SkillCard
                skill={skill}
                expanded={expandedSkill === skill.id}
                delay={si}
                generatingGraph={graphFor === skill.id}
                assessing={assessFor === skill.id}
                assessError={assessErr?.id === skill.id ? assessErr.msg : null}
                onToggle={() => toggleExpand(skill.id)}
                onGenerateGraph={() => handleGenerateGraph(skill.id)}
                onAssess={() => handleAssess(skill.id)}
                onEdit={() => setEditingSkill(skill)}
                onDelete={() => setDeleteSkillTarget(skill.id)}
              />
              {/* 详情跟在被点的那张卡片后面展开。放在网格外面时，14 张卡片要点完滚 1200px
                  才看得见 —— 实测「点卡片没有动静」就是这个 */}
              {expandedSkill === skill.id && (() => {
                // 只在图谱确实属于当前技能时才渲染，否则展开 A 再展开 B 会闪出 A 的树
                const ownGraph = graphSkillId === skill.id ? knowledgeGraph : null;
                return (
              <div className="col-span-full bg-canvas rounded-xl border border-blue/20 overflow-hidden">
                <div className="flex items-center justify-between gap-3 px-4 py-2 bg-blue-light/20 text-xs text-blue font-medium border-b border-blue/10">
                  <span>{skill.name} · 详细信息</span>
                  {/* 自评只在展开区（D1）：卡片正面整张可点展开，滑块放正面等于把「点中心展开」
                      变成「误改自评」—— 实测把本技能从「未验证」改成了 50 */}
                  <div className="flex items-center gap-1.5 shrink-0" data-testid="skill-proficiency">
                    <span className="text-[11px] font-normal text-blue/70">自评</span>
                    <ProficiencySlider skill={skill} />
                  </div>
                </div>
                {/* 知识图谱 —— 技能工作台（实施顺序 ⑦）会把它做成主体，这里先够看 */}
                {skill.has_graph && (
                  <div className="px-4 py-3 border-b border-hairline" data-testid="skill-graph">
                    <div className="flex items-center justify-between gap-2 mb-2">
                      <div className="flex items-center gap-2">
                        <h4 className="text-sm font-semibold text-ink">知识图谱</h4>
                        {ownGraph?.degraded && (
                          <span
                            title={`结构约束没满足：${ownGraph.issues.join("；")}`}
                            className="text-[11px] rounded-full px-2 py-0.5 font-medium bg-amber/10 text-amber"
                          >
                            结构降级
                          </span>
                        )}
                      </div>
                      <div className="bg-surface rounded-full p-1 text-xs shrink-0" data-testid="graph-view-toggle">
                        {([["mastery", "掌握度"], ["structure", "结构"]] as const).map(([v, text]) => (
                          <button
                            key={v}
                            onClick={() => setGraphView(v)}
                            className={`rounded-full px-3 py-1 font-semibold transition-colors ${
                              graphView === v ? "bg-canvas shadow-sm text-ink" : "text-slate hover:text-ink"
                            }`}
                          >{text}</button>
                        ))}
                      </div>
                    </div>
                    {!ownGraph?.nodes.length
                      ? <p className="text-xs text-muted">加载中…</p>
                      : graphView === "mastery"
                        ? <ScoreMap nodes={ownGraph.nodes} scores={ownGraph.scores ?? {}} label={skill.name} />
                        : <KnowledgeGraph nodes={ownGraph.nodes} />}
                  </div>
                )}
                <div className="p-4 grid grid-cols-1 md:grid-cols-2 gap-6">
                          {/* Learning Resources */}
                          <div>
                            <div className="flex items-center justify-between mb-3">
                              <h4 className="text-sm font-semibold text-ink">学习资源</h4>
                              <button
                                onClick={() => {
                                  setNewResource({ title: "", url: "", type: "article" });
                                  addResource(skill.id, { title: "新资源", url: "", type: "article" });
                                }}
                                className="text-xs text-blue hover:text-blue/80 font-medium"
                              >
                                + 添加
                              </button>
                            </div>
                            <div className="space-y-2">
                              {resources.map((r) => (
                                <div key={r.id}>
                                  {editingResourceId === r.id ? (
                                    <div className="bg-canvas rounded-lg border border-blue/30 px-3 py-2 space-y-2">
                                      <input
                                        value={editResourceData.title}
                                        onChange={(e) => setEditResourceData({ ...editResourceData, title: e.target.value })}
                                        className="w-full border border-hairline rounded px-2 py-1 text-sm outline-none focus:border-blue"
                                        placeholder="资源名称"
                                      />
                                      <div className="flex items-center gap-2">
                                        <input
                                          value={editResourceData.url}
                                          onChange={(e) => setEditResourceData({ ...editResourceData, url: e.target.value })}
                                          className="flex-1 border border-hairline rounded px-2 py-1 text-sm outline-none focus:border-blue"
                                          placeholder="URL"
                                        />
                                        <select
                                          value={editResourceData.type}
                                          onChange={(e) => setEditResourceData({ ...editResourceData, type: e.target.value })}
                                          className="border border-hairline rounded px-2 py-1 text-sm bg-canvas"
                                        >
                                          <option value="article">文章</option>
                                          <option value="video">视频</option>
                                          <option value="course">课程</option>
                                          <option value="book">书籍</option>
                                        </select>
                                      </div>
                                      <div className="flex items-center justify-between">
                                        <label className="flex items-center gap-1.5 text-sm text-slate">
                                          <input
                                            type="checkbox"
                                            checked={editResourceData.completed}
                                            onChange={(e) => setEditResourceData({ ...editResourceData, completed: e.target.checked })}
                                          />
                                          已完成
                                        </label>
                                        <div className="flex gap-2">
                                          <button
                                            onClick={() => {
                                              updateResource(skill.id, r.id, editResourceData);
                                              setEditingResourceId(null);
                                            }}
                                            className="text-xs text-green font-medium"
                                          >
                                            保存
                                          </button>
                                          <button
                                            onClick={() => setEditingResourceId(null)}
                                            className="text-xs text-slate"
                                          >
                                            取消
                                          </button>
                                        </div>
                                      </div>
                                    </div>
                                  ) : (
                                    <div className="flex items-center justify-between bg-canvas rounded-lg border border-hairline px-3 py-2 group">
                                      <div className="flex items-center gap-2 min-w-0">
                                        <button
                                          onClick={() => updateResource(skill.id, r.id, { completed: !r.completed })}
                                          className={`text-xs shrink-0 ${r.completed ? "text-green" : "text-muted"}`}
                                        >
                                          {r.completed ? "✓" : "○"}
                                        </button>
                                        {r.url ? (
                                          <a
                                            href={r.url}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            onClick={(e) => e.stopPropagation()}
                                            className={`text-sm truncate hover:underline ${
                                              r.completed ? "text-muted line-through" : "text-blue"
                                            }`}
                                          >
                                            {r.title}
                                          </a>
                                        ) : (
                                          <span className={`text-sm truncate ${r.completed ? "text-muted line-through" : "text-charcoal"}`}>
                                            {r.title}
                                          </span>
                                        )}
                                        <span className="text-xs text-muted bg-surface rounded-full px-1.5 py-0.5 shrink-0">{r.type}</span>
                                      </div>
                                      <div className="flex items-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                                        <button
                                          onClick={() => {
                                            setEditingResourceId(r.id);
                                            setEditResourceData({ title: r.title, url: r.url, type: r.type, completed: r.completed });
                                          }}
                                          className="text-xs text-slate hover:text-blue"
                                        >
                                          编辑
                                        </button>
                                        <button
                                          onClick={() => setDeleteResourceTarget({ skillId: skill.id, id: r.id, title: r.title })}
                                          className="text-xs text-red/60 hover:text-red"
                                        >
                                          删除
                                        </button>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              ))}
                              {resources.length === 0 && (
                                <p className="text-sm text-muted">暂无学习资源，点击"+ 添加"创建</p>
                              )}
                            </div>
                          </div>

                          {/* Interview Questions */}
                          <div>
                            <div className="flex items-center justify-between mb-3">
                              <h4 className="text-sm font-semibold text-ink">面试题</h4>
                              <button
                                onClick={() => {
                                  setNewQuestion({ question: "", answer: "", difficulty: "medium" });
                                  addQuestion(skill.id, { question: "新面试题", answer: "", difficulty: "medium" });
                                }}
                                className="text-xs text-blue hover:text-blue/80 font-medium"
                              >
                                + 添加
                              </button>
                            </div>
                            <div className="space-y-2">
                              {questions.map((q) => (
                                <div key={q.id}>
                                  {editingQuestionId === q.id ? (
                                    <div className="bg-canvas rounded-lg border border-blue/30 px-3 py-2 space-y-2">
                                      <input
                                        value={editQuestionData.question}
                                        onChange={(e) => setEditQuestionData({ ...editQuestionData, question: e.target.value })}
                                        className="w-full border border-hairline rounded px-2 py-1 text-sm outline-none focus:border-blue"
                                        placeholder="面试题"
                                      />
                                      <textarea
                                        value={editQuestionData.answer}
                                        onChange={(e) => setEditQuestionData({ ...editQuestionData, answer: e.target.value })}
                                        className="w-full border border-hairline rounded px-2 py-1 text-sm outline-none focus:border-blue resize-none"
                                        rows={2}
                                        placeholder="答案"
                                      />
                                      <div className="flex items-center justify-between">
                                        <select
                                          value={editQuestionData.difficulty}
                                          onChange={(e) => setEditQuestionData({ ...editQuestionData, difficulty: e.target.value })}
                                          className="border border-hairline rounded px-2 py-1 text-sm bg-canvas"
                                        >
                                          <option value="easy">简单</option>
                                          <option value="medium">中等</option>
                                          <option value="hard">困难</option>
                                        </select>
                                        <div className="flex gap-2">
                                          <button
                                            onClick={() => {
                                              updateQuestion(skill.id, q.id, editQuestionData);
                                              setEditingQuestionId(null);
                                            }}
                                            className="text-xs text-green font-medium"
                                          >
                                            保存
                                          </button>
                                          <button
                                            onClick={() => setEditingQuestionId(null)}
                                            className="text-xs text-slate"
                                          >
                                            取消
                                          </button>
                                        </div>
                                      </div>
                                    </div>
                                  ) : (
                                    <details className="bg-canvas rounded-lg border border-hairline group">
                                      <summary className="px-3 py-2 text-sm text-charcoal cursor-pointer flex items-center gap-2">
                                        <span className={`text-xs rounded-full px-1.5 py-0.5 font-medium ${
                                          q.difficulty === "easy" ? "bg-green/10 text-green" :
                                          q.difficulty === "hard" ? "bg-red/10 text-red" :
                                          "bg-amber/10 text-amber"
                                        }`}>
                                          {q.difficulty === "easy" ? "简单" : q.difficulty === "hard" ? "困难" : "中等"}
                                        </span>
                                        <span className="flex-1 min-w-0 truncate">{q.question}</span>
                                        <span className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity shrink-0" onClick={(e) => e.preventDefault()}>
                                          <button
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setEditingQuestionId(q.id);
                                              setEditQuestionData({ question: q.question, answer: q.answer, difficulty: q.difficulty });
                                            }}
                                            className="text-xs text-slate hover:text-blue"
                                          >
                                            编辑
                                          </button>
                                          <button
                                            onClick={(e) => {
                                              e.stopPropagation();
                                              setDeleteQuestionTarget({ skillId: skill.id, id: q.id, question: q.question });
                                            }}
                                            className="text-xs text-red/60 hover:text-red"
                                          >
                                            删除
                                          </button>
                                        </span>
                                      </summary>
                                      <div className="px-3 pb-3 pt-1 text-sm text-slate border-t border-hairline mt-1">
                                        {q.answer || "暂无答案"}
                                      </div>
                                    </details>
                                  )}
                                </div>
                              ))}
                              {questions.length === 0 && (
                                <p className="text-sm text-muted">暂无面试题，点击"+ 添加"创建</p>
                              )}
                            </div>
                          </div>

                          {/* Quiz Platform Questions */}
                          {quizQs[skill.id] && quizQs[skill.id].length > 0 && (
                            <div className="md:col-span-2">
                              <div className="flex items-center justify-between mb-3">
                                <h4 className="text-sm font-semibold text-ink">AI 生成题目</h4>
                                <div className="flex items-center gap-3">
                                  <button
                                    onClick={() =>
                                      exportQuestionsToPDF({
                                        title: `${skill.name} · 复习题`,
                                        subtitle: `共 ${quizQs[skill.id].length} 题`,
                                        questions: quizQs[skill.id],
                                        showAnswers: true,
                                      })
                                    }
                                    className="text-xs text-blue hover:text-blue/80 font-medium"
                                  >
                                    导出 PDF
                                  </button>
                                  <button
                                    onClick={() => navigate("/quiz")}
                                    className="text-xs text-blue hover:text-blue/80 font-medium"
                                  >
                                    去刷题 →
                                  </button>
                                </div>
                              </div>
                              <div className="space-y-2">
                                {quizQs[skill.id].slice(0, 5).map((q) => (
                                  <div key={q.id} className="flex items-center gap-2 bg-canvas rounded-lg border border-hairline px-3 py-2">
                                    <span className="text-xs text-muted bg-surface rounded-full px-1.5 py-0.5 shrink-0">
                                      {q.type === "single_choice" ? "单选" : q.type === "multi_choice" ? "多选" : "问答"}
                                    </span>
                                    <span className="text-sm text-charcoal truncate">{q.question_text}</span>
                                  </div>
                                ))}
                                {quizQs[skill.id].length > 5 && (
                                  <p className="text-xs text-muted text-center">...还有 {quizQs[skill.id].length - 5} 题</p>
                                )}
                              </div>
                            </div>
                          )}

                          {/* AI Learning Plan */}
                          <div className="md:col-span-2">
                            <div className="flex items-center justify-between mb-3">
                              <h4 className="text-sm font-semibold text-ink">AI 学习计划</h4>
                              {learningPlan && (
                                <button
                                  onClick={() => handleExportMarkdown(skill.id, skill.name)}
                                  className="flex items-center gap-1 text-xs text-blue hover:text-blue/80 font-medium transition-colors"
                                >
                                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                                  </svg>
                                  导出 Markdown
                                </button>
                              )}
                            </div>
                            {learningPlan ? (
                              <div className="space-y-4">
                                {hasUnavailableField(learningPlan) && (
                                  <AIErrorBox
                                    message="AI 服务暂不可用，请稍后再试"
                                    onRetry={() => !loadingPlan && generateLearningPlan(skill.id, learningPlanLevel[skill.id] ?? "熟悉", priorUnderstanding[skill.id] ?? "")}
                                    retryLabel="重新生成计划"
                                  />
                                )}
                                <div className="flex items-center gap-2">
                                  <span className="text-xs text-muted bg-surface rounded-full px-2 py-0.5">
                                    要求程度：{learningPlan.required_level}
                                  </span>
                                </div>
                                {/* Steps */}
                                <div className="space-y-3">
                                  {learningPlan.steps.filter((s) => !isUnavailable(s.description ?? "")).map((step) => {
                                    const score = getStepScore(skill.id, step.step);
                                    const ringColor = score >= 70 ? "#059669" : score >= 40 ? "#1456f0" : "#d97706";
                                    const ringRadius = 11;
                                    const ringCircum = 2 * Math.PI * ringRadius;
                                    return (
                                      <div
                                        key={step.step}
                                        className={`rounded-lg border p-3.5 transition-all cursor-pointer group ${
                                          score >= 80
                                            ? "bg-canvas border-green/20"
                                            : score >= 40
                                            ? "bg-canvas border-hairline hover:border-blue/30"
                                            : "bg-canvas border-hairline hover:border-blue/30"
                                        }`}
                                        onClick={() => {
                                          if (!learningPanel?.open) {
                                            setLearningPanel({
                                              open: true,
                                              skillId: skill.id,
                                              skillName: skill.name,
                                              step: {
                                                title: step.title,
                                                description: step.description,
                                                topics: step.topics || [],
                                                stepNumber: step.step,
                                                estimated_hours: step.estimated_hours,
                                                type: step.type,
                                                nodeIds: step.node_ids,
                                              },
                                              requiredLevel: learningPlan.required_level,
                                              // 单元分到的那块：step.node_ids 去图谱里取子树
                                              block: step.node_ids?.length && ownGraph
                                                ? findNodes(ownGraph.nodes, step.node_ids)
                                                : [],
                                            });
                                          }
                                        }}
                                      >
                                        <div className="flex items-start gap-3">
                                          {/* ── Circular progress ring ── */}
                                          <div className="relative shrink-0 mt-0.5">
                                            <svg width="30" height="30" className="transform -rotate-90">
                                              <circle cx="15" cy="15" r={ringRadius} fill="none" stroke="#e2e8f0" strokeWidth="2.5" />
                                              <circle
                                                cx="15" cy="15" r={ringRadius}
                                                fill="none"
                                                stroke={ringColor}
                                                strokeWidth="2.5"
                                                strokeLinecap="round"
                                                strokeDasharray={ringCircum}
                                                strokeDashoffset={ringCircum * (1 - score / 100)}
                                                className="transition-all duration-700 ease-out"
                                              />
                                            </svg>
                                            <span className="absolute inset-0 flex items-center justify-center text-[10px] font-bold"
                                              style={{ color: score >= 80 ? '#059669' : score >= 40 ? '#1456f0' : '#94a3b8' }}
                                            >
                                              {step.step}
                                            </span>
                                          </div>

                                          <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-2">
                                              <p className={`text-sm font-semibold transition-colors ${
                                                score >= 80 ? "text-charcoal" : "text-charcoal"
                                              }`}>
                                                {step.title}
                                              </p>
                                              {score > 0 && (
                                                <span
                                                  className="text-xs font-bold ml-auto tabular-nums"
                                                  style={{ color: ringColor }}
                                                >
                                                  {Math.round(score)}%
                                                </span>
                                              )}
                                            </div>
                                            <p className="text-xs text-slate mt-1 leading-relaxed">
                                              {step.description}
                                            </p>
                                            {(() => {
                                              // 知识点标签来自单元概述生成时缓存的关键词（服务端 ai_cache），生成后才展示
                                              const kws = stepKeywords[`${skill.id}-${step.step}`] ?? [];
                                              if (kws.length === 0) return null;
                                              return (
                                                <div className="flex flex-wrap gap-1.5 mt-2">
                                                  {kws.map((t, ti) => (
                                                    <span
                                                      key={ti}
                                                      className={`text-xs rounded-full px-2.5 py-0.5 ${
                                                        score >= 80
                                                          ? "bg-surface/50 text-muted/70"
                                                          : "bg-surface text-slate"
                                                      }`}
                                                    >
                                                      {t}
                                                    </span>
                                                  ))}
                                                </div>
                                              );
                                            })()}
                                            {step.estimated_hours > 0 && (
                                              <p className="text-xs text-muted mt-1.5 flex items-center gap-1">
                                                <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                                  <path strokeLinecap="round" strokeLinejoin="round" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                                                </svg>
                                                预估 {step.estimated_hours} 小时
                                              </p>
                                            )}
                                          </div>
                                        </div>
                                        {/* ── Bottom bar: progress + complete button ── */}
                                        <div className="mt-2.5 pt-2 border-t border-hairline/50 flex items-center gap-3">
                                          {score > 0 && (
                                            <div className="flex-1 flex items-center gap-2 min-w-0">
                                              <div className="flex-1 h-1 bg-surface rounded-full overflow-hidden">
                                                <div
                                                  className="h-full rounded-full transition-all duration-500"
                                                  style={{
                                                    width: `${Math.min(100, score)}%`,
                                                    backgroundColor: ringColor,
                                                  }}
                                                />
                                              </div>
                                              <span className="text-[10px] text-muted/60 shrink-0">
                                                {score < 30 ? "开始记笔记" : score < 60 ? "继续完善" : score < 80 ? "再加把劲" : "接近完成"}
                                              </span>
                                            </div>
                                          )}
                                          <div className="ml-auto shrink-0 flex items-center gap-3">
                                          <button
                                            onClick={(e) => { e.stopPropagation(); handleUnitQuiz(skill.id, `${skill.id}-${step.step}`, step.node_ids); }}
                                            disabled={quizBusy !== null}
                                            title="按这块图谱出一套题，答完分数落回这块节点"
                                            className="shrink-0 text-xs font-medium text-blue hover:text-blue/80 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                                          >
                                            {quizBusy === `${skill.id}-${step.step}` ? "出题中…" : "考一考"}
                                          </button>
                                          {isStepCompleted(skill.id, step.step) ? (
                                            <button
                                              onClick={(e) => { e.stopPropagation(); toggleStepComplete(skill.id, step.step); }}
                                              className="shrink-0 text-xs font-medium text-green hover:text-green/80 transition-colors flex items-center gap-1"
                                            >
                                              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                                                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                                              </svg>
                                              已完成
                                            </button>
                                          ) : (
                                            <button
                                              onClick={(e) => { e.stopPropagation(); toggleStepComplete(skill.id, step.step); }}
                                              className="shrink-0 text-xs font-medium text-slate hover:text-blue transition-colors flex items-center gap-1"
                                            >
                                              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                                                <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                                              </svg>
                                              标记完成
                                            </button>
                                          )}
                                          </div>
                                        </div>
                                        {quizErr?.key === `${skill.id}-${step.step}` && (
                                          <p className="mt-1.5 text-[11px] text-red">{quizErr.msg}</p>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                                {/* Milestones */}
                                {learningPlan.milestones.length > 0 && (
                                  <div>
                                    <p className="text-xs font-medium text-muted mb-2">学习目标</p>
                                    <ul className="space-y-1">
                                      {learningPlan.milestones.map((m, mi) => (
                                        <li key={mi} className="flex items-start gap-2 text-sm text-slate">
                                          <span className="text-green mt-0.5 shrink-0">✓</span>
                                          <span>{m}</span>
                                        </li>
                                      ))}
                                    </ul>
                                  </div>
                                )}
                              </div>
                            ) : !skill.has_graph ? (
                              <p className="text-sm text-muted">
                                先点上面的「生成图谱」—— 学习计划是把知识图谱切分成学习单元得来的，没有图谱就没有可切的块。
                              </p>
                            ) : (
                              <div className="bg-surface/50 rounded-lg border border-hairline p-4 space-y-3">
                                <p className="text-sm text-muted">根据你的掌握程度和现状，生成个性化学习计划</p>
                                {error && (
                                  <p className="text-xs text-red bg-red/5 border border-red/20 rounded-lg px-3 py-2">{error}</p>
                                )}
                                <div>
                                  <label className="text-xs text-slate font-medium block mb-1.5">你现在会多少？填得越具体，计划越贴合你 <span className="text-muted/70">(选填)</span></label>
                                  <textarea
                                    value={priorUnderstanding[skill.id] ?? ""}
                                    onChange={(e) => setPriorUnderstanding((p) => ({ ...p, [skill.id]: e.target.value }))}
                                    placeholder="例如：React 会写组件但没碰过 Hooks / 只听过 Vue 从没写过 / 平时写业务，性能优化是空白…"
                                    rows={2}
                                    className="w-full border border-hairline rounded-lg px-3 py-2 text-sm bg-canvas outline-none focus:border-blue resize-none placeholder:text-muted/50"
                                  />
                                </div>
                                <div className="flex items-center justify-center gap-2">
                                  <select
                                    value={learningPlanLevel[skill.id] ?? "熟悉"}
                                    onChange={(e) => setLearningPlanLevel((l) => ({ ...l, [skill.id]: e.target.value }))}
                                    className="border border-hairline rounded-lg px-3 py-1.5 text-sm bg-canvas outline-none focus:border-blue"
                                  >
                                    <option value="了解">了解</option>
                                    <option value="熟悉">熟悉</option>
                                    <option value="精通">精通</option>
                                  </select>
                                  <button
                                    onClick={() => generateLearningPlan(skill.id, learningPlanLevel[skill.id] ?? "熟悉", priorUnderstanding[skill.id] ?? "")}
                                    disabled={loadingPlan}
                                    className="bg-blue text-white rounded-full px-4 py-1.5 text-sm font-medium hover:bg-blue/90 active:scale-95 disabled:opacity-50 transition-all"
                                  >
                                    {loadingPlan ? "后台生成中…" : "生成学习计划"}
                                  </button>
                                </div>
                                {loadingPlan && (
                                  <p className="text-xs text-muted text-center mt-1">生成 + AI 自检通常需 1-3 分钟 · <ElapsedTime startedAt={planStartedAt} /> · 可收起页面后台等待，完成后自动显示</p>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                        </div>
                );
              })()}
              </Fragment>
            ))}
          </div>
        </div>
      )}

      {/* Learning Panel (right drawer) */}
      {learningPanel && (
        <LearningPanel
          open={learningPanel.open}
          skillName={learningPanel.skillName}
          skillId={learningPanel.skillId}
          step={learningPanel.step}
          requiredLevel={learningPanel.requiredLevel}
          stepType={learningPanel.step.type}
          block={learningPanel.block}
          onClose={() => {
            // Cornell 笔记完成度只在前端本地算分展示，不落库。
            // 停掉的 /proficiency-from-steps 曾把笔记字数启发式当成自评写进 skill.proficiency。
            const sid = learningPanel.skillId;
            const plan = useSkillStore.getState().learningPlan;
            if (plan && plan.steps.length > 0) {
              const scoresMap: Record<number, number> = {};
              // 手动标记完成的步骤覆盖为满分
              plan.steps.forEach((s) => { scoresMap[s.step] = getStepScore(sid, s.step); });
              setStepScores((prev) => ({ ...prev, [sid]: scoresMap }));
            }
            // 只关动画不卸载：后台生成中的讲解/知识点请求继续，重开面板时加载状态保留
            setLearningPanel((p) => (p ? { ...p, open: false } : p));
          }}
          onAddResource={(title, url) => handleAddResourceFromTopic(learningPanel.skillId, title, url)}
        />
      )}

      {/* Edit modal */}
      {editingSkill && (
        <EditSkillModal
          skill={editingSkill}
          categories={allCategories.filter((c) => c !== "全部")}
          onClose={() => setEditingSkill(null)}
          onSave={(data) => handleEdit(editingSkill, data)}
        />
      )}

      {/* Stats */}
      {!loading && skills.length > 0 && (
        <div className="mt-6 flex items-center gap-4 text-xs text-muted flex-wrap">
          <span>总计 {skills.length} 项技能</span>
          {allCategories.filter((c) => c !== "全部").map((cat) => {
            const count = skills.filter((s) => s.category === cat).length;
            return count > 0 ? <span key={cat}>{cat}: {count}</span> : null;
          })}
        </div>
      )}

      {/* Delete confirmations */}
      <ConfirmDialog
        open={deleteSkillTarget !== null}
        title="删除技能"
        message="删除后无法恢复，确定要删除这项技能吗？"
        confirmLabel="确认删除"
        onConfirm={async () => {
          if (deleteSkillTarget !== null) {
            await deleteSkill(deleteSkillTarget);
            setDeleteSkillTarget(null);
          }
        }}
        onCancel={() => setDeleteSkillTarget(null)}
      />
      <ConfirmDialog
        open={deleteResourceTarget !== null}
        title="删除学习资源"
        message={`确定要删除「${deleteResourceTarget?.title || ""}」吗？`}
        confirmLabel="确认删除"
        onConfirm={async () => {
          if (deleteResourceTarget) {
            await deleteResource(deleteResourceTarget.skillId, deleteResourceTarget.id);
            setDeleteResourceTarget(null);
          }
        }}
        onCancel={() => setDeleteResourceTarget(null)}
      />
      <ConfirmDialog
        open={deleteQuestionTarget !== null}
        title="删除面试题"
        message={`确定要删除「${deleteQuestionTarget?.question?.slice(0, 50) || ""}」吗？`}
        confirmLabel="确认删除"
        onConfirm={async () => {
          if (deleteQuestionTarget) {
            await deleteQuestion(deleteQuestionTarget.skillId, deleteQuestionTarget.id);
            setDeleteQuestionTarget(null);
          }
        }}
        onCancel={() => setDeleteQuestionTarget(null)}
      />
    </div>
  );
}
