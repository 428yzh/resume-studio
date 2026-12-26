import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTruthStore } from "@core/stores/truthStore";
import { useAuthStore } from "@core/stores/authStore";
import { useSkillStore } from "@core/stores/skillStore";
import { DEMO_TRUTH_QUESTIONS } from "@core/demo/demoContent";
import type { TruthQuestion } from "@core/models/truth";
import MarkdownContent from "@web/components/MarkdownContent";
import LoadingDots from "@web/components/LoadingDots";
import { useLoginPrompt } from "@web/hooks/useLoginPrompt";
import {
  ArrowLeft, ArrowRight, BookmarkSimple, CheckCircle, Lock, Notebook, Sparkle, X,
} from "@phosphor-icons/react";

const DIFFS = [
  { key: "easy", label: "入门", hint: "先背这些：概念、定义、是什么" },
  { key: "medium", label: "进阶", hint: "机制、对比、常见场景" },
  { key: "hard", label: "困难", hint: "原理、取舍、复杂场景" },
] as const;

const BADGE: Record<string, string> = {
  easy: "bg-green/10 text-green",
  medium: "bg-amber/10 text-amber",
  hard: "bg-red/10 text-red",
};

/** 面试题库：查阅（分类 + 从易到难）+ 记忆（侧栏卡片 + 遮盖 + Anki 自评）。 */
export default function TruthLibrary() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const { promptLogin, loginDialog } = useLoginPrompt();
  const storeQuestions = useTruthStore((s) => s.questions);
  const storeTotal = useTruthStore((s) => s.total);
  const storeLoading = useTruthStore((s) => s.loading);
  const storeError = useTruthStore((s) => s.error);
  const fetchQuestions = useTruthStore((s) => s.fetchQuestions);
  const setQuestionState = useTruthStore((s) => s.setQuestionState);
  const skills = useSkillStore((s) => s.skills);
  const fetchSkills = useSkillStore((s) => s.fetchSkills);
  const syncQuestions = useSkillStore((s) => s.syncQuestions);

  // 游客看示例题，不发 API（真接口在没登录时会 401，触发全局踢出）
  const questions = user ? storeQuestions : DEMO_TRUTH_QUESTIONS;
  const total = user ? storeTotal : DEMO_TRUTH_QUESTIONS.length;
  const loading = user ? storeLoading : false;
  const error = user ? storeError : null;
  const requireLogin = () => {
    if (user) return true;
    promptLogin();
    return false;
  };

  const [category, setCategory] = useState("all");
  const [difficulty, setDifficulty] = useState("all");
  const [query, setQuery] = useState("");
  const [onlyFavorite, setOnlyFavorite] = useState(false);
  const [onlyFamiliar, setOnlyFamiliar] = useState(false);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [cardOpen, setCardOpen] = useState(false);
  const [answerOpen, setAnswerOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState("");
  const [noteSaved, setNoteSaved] = useState(false);
  const [loadingSkillId, setLoadingSkillId] = useState<number | null>(null);
  const [categoryErr, setCategoryErr] = useState("");

  useEffect(() => {
    if (user) fetchQuestions({ company: "", tech: "", q: "", favorite: false, familiar: false });
  }, [fetchQuestions, user]);

  useEffect(() => {
    if (user) void fetchSkills();
  }, [fetchSkills, user]);

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const q of questions) {
      for (const tag of q.tech_tags || []) counts.set(tag, (counts.get(tag) || 0) + 1);
    }
    const loaded = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .map(([label, count]) => ({ key: label, label, count, pending: false, skillId: undefined }));
    // 已加载过的技能不再显示「未加载」；没同步过的技能在分类里露出来，点一下补题
    const pending = user
      ? skills
          .filter((s) => s.questions_synced === false && !counts.has(s.name))
          .map((s) => ({
            key: `skill:${s.id}`, label: s.name, count: 0, pending: true, skillId: s.id,
          }))
      : [];
    return [
      { key: "all", label: "全部", count: total || questions.length, pending: false, skillId: undefined },
      ...loaded,
      ...pending,
    ];
  }, [questions, total, skills, user]);

  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return questions.filter((q) => {
      if (category !== "all" && !(q.tech_tags || []).includes(category)) return false;
      if (difficulty !== "all" && (q.difficulty || "medium") !== difficulty) return false;
      if (onlyFavorite && !q.favorite) return false;
      if (onlyFamiliar && !q.familiar) return false;
      if (keyword && !`${q.question} ${q.answer_ai} ${q.note || ""}`.toLowerCase().includes(keyword)) return false;
      return true;
    });
  }, [questions, category, difficulty, onlyFavorite, onlyFamiliar, query]);

  useEffect(() => {
    if (!cardOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCardOpen(false);
    };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [cardOpen]);

  const selected = questions.find((q) => q.id === selectedId) || null;
  const familiarCount = questions.filter((q) => q.familiar).length;
  const dueCount = questions.filter(
    (q) => q.review_due && new Date(q.review_due).getTime() <= Date.now()
  ).length;

  const resetCard = () => {
    setAnswerOpen(false);
    setNoteOpen(false);
    setNoteDraft("");
    setNoteSaved(false);
  };

  const pick = (id: number) => {
    setSelectedId(id);
    setCardOpen(true);
    resetCard();
  };

  const startReview = () => {
    const pool = filtered.length ? filtered : questions;
    const due = pool.find(
      (q) => q.review_due && new Date(q.review_due).getTime() <= Date.now()
    );
    const next = due || pool.find((q) => !q.familiar) || pool[0];
    if (next) pick(next.id);
  };

  const goNext = () => {
    const pool = filtered.length ? filtered : questions;
    if (!pool.length) return;
    const index = pool.findIndex((q) => q.id === selectedId);
    pick(pool[(index + 1) % pool.length].id);
  };

  const goPrev = () => {
    const pool = filtered.length ? filtered : questions;
    if (!pool.length) return;
    const index = pool.findIndex((q) => q.id === selectedId);
    pick(pool[(index - 1 + pool.length) % pool.length].id);
  };

  const saveNote = async () => {
    if (!selected || !requireLogin()) return;
    await setQuestionState(selected.id, { note: noteDraft });
    setNoteSaved(true);
  };

  const rate = async (rating: "again" | "hard" | "good" | "easy") => {
    if (!selected || !requireLogin()) return;
    await setQuestionState(selected.id, { review_rating: rating });
    goNext();
  };

  const openNote = () => {
    if (!selected) return;
    setNoteDraft(selected.note || "");
    setNoteOpen(true);
  };

  const loadSkillQuestions = async (skillId: number) => {
    if (!requireLogin() || loadingSkillId !== null) return;
    setLoadingSkillId(skillId);
    setCategoryErr("");
    try {
      await syncQuestions(skillId);
      // 后台任务没有进度接口：5 秒后刷一次题库和技能状态
      window.setTimeout(() => {
        void fetchQuestions();
        void fetchSkills();
        setLoadingSkillId(null);
      }, 5000);
    } catch (e) {
      setCategoryErr((e as Error).message || "加载失败，请重试");
      setLoadingSkillId(null);
    }
  };

  return (
    <div className="page-shell pb-10">
      <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[12px] text-muted">学习区 / 面试题库</div>
          <h1 className="mt-1.5 text-[26px] font-semibold leading-[1.15] tracking-[-.01em] text-ink">
            面试题库
          </h1>
          <p className="mt-[7px] text-[13px] text-muted">
            按技术分类查真实面试题，<b className="font-medium text-charcoal">从易到难</b>；
            点开题目进入记忆卡，答案和笔记默认遮住。
          </p>
        </div>
        <div className="flex items-center gap-3 pt-0.5">
          <div className="text-right text-[11.5px] leading-5 text-muted">
            今日待复习 <b className="font-semibold text-ink">{dueCount}</b>
            <br />
            已熟悉 <b className="font-semibold text-ink">{familiarCount}</b> / {total || questions.length}
          </div>
          <button
            onClick={startReview}
            className="rounded-full bg-blue px-4 py-2 text-[12.5px] font-semibold text-white hover:bg-blue/90 active:scale-95"
          >
            开始记忆
          </button>
        </div>
      </header>

      <div className="mb-4 border-b border-hairline pb-3">
        <div className="mb-2.5 flex flex-wrap gap-1.5">
          {categories.map((c) => (
            <button
              key={c.key}
              disabled={c.pending && loadingSkillId !== null}
              onClick={() => {
                if (c.pending && c.skillId != null) {
                  void loadSkillQuestions(c.skillId);
                  return;
                }
                setCategory(c.key);
                const first = questions.find(
                  (q) => c.key === "all" || (q.tech_tags || []).includes(c.key)
                );
                if (first && selected && !(c.key === "all" || (selected.tech_tags || []).includes(c.key))) {
                  pick(first.id);
                }
              }}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11.5px] ${
                c.pending
                  ? "border-dashed border-[#d8d7d3] bg-surface text-muted hover:text-ink"
                  : category === c.key
                    ? "border-blue/35 bg-blue-light font-medium text-blue"
                    : "border-hairline bg-canvas text-slate hover:bg-surface hover:text-ink"
              } disabled:opacity-50`}
            >
              {c.label}
              <span className="text-[10px] text-muted">
                {c.pending
                  ? loadingSkillId === c.skillId ? "加载中…" : "未加载"
                  : c.count}
              </span>
            </button>
          ))}
        </div>
        {categoryErr && <p className="mb-2 text-[11px] text-red">{categoryErr}</p>}
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜题目或答案，比如「RAG」「缓存」"
            className="min-w-[200px] max-w-[340px] flex-1 rounded-md border border-hairline bg-canvas px-2.5 py-1.5 text-[12.5px] text-ink outline-none placeholder:text-muted focus:border-blue/50"
          />
          <div className="inline-flex gap-0.5 rounded-full border border-hairline bg-surface p-1">
            {["all", ...DIFFS.map((d) => d.key)].map((key) => (
              <button
                key={key}
                onClick={() => setDifficulty(key)}
                className={`rounded-full px-2.5 py-1 text-[11.5px] ${
                  difficulty === key ? "bg-canvas font-medium text-ink shadow-sm" : "text-slate"
                }`}
              >
                {key === "all" ? "全部" : DIFFS.find((d) => d.key === key)?.label}
              </button>
            ))}
          </div>
          <label className="inline-flex items-center gap-1.5 text-[11.5px] text-slate">
            <input type="checkbox" checked={onlyFavorite} onChange={(e) => setOnlyFavorite(e.target.checked)} className="h-[13px] w-[13px] accent-blue" />
            只看收藏
          </label>
          <label className="inline-flex items-center gap-1.5 text-[11.5px] text-slate">
            <input type="checkbox" checked={onlyFamiliar} onChange={(e) => setOnlyFamiliar(e.target.checked)} className="h-[13px] w-[13px] accent-blue" />
            只看已熟悉
          </label>
        </div>
      </div>

      {error && (
        <div className="mb-4 flex items-center gap-3 rounded-md border border-red/20 bg-red-light/50 px-3.5 py-2.5 text-[12.5px] text-red">
          <span className="min-w-0 flex-1 truncate">{error}</span>
          <button onClick={() => fetchQuestions()} className="shrink-0 font-medium hover:underline">重试</button>
        </div>
      )}

      {loading && questions.length === 0 && <div className="flex justify-center py-16"><LoadingDots /></div>}

      {!loading && questions.length === 0 && (
        <div className="mt-8 rounded-lg border border-hairline px-6 py-12 text-center">
          <h2 className="text-[14px] font-semibold text-ink">题库还是空的</h2>
          <p className="mt-1.5 text-[12.5px] text-slate">
            加技能后会自动同步技术面试题，并生成标准答案；过一会儿刷新即可。
          </p>
        </div>
      )}

      {questions.length > 0 && filtered.length === 0 && (
        <div className="mt-8 rounded-lg border border-hairline px-6 py-10 text-center">
          <p className="text-[13px] text-slate">这个筛选下没有题目</p>
          <button
            onClick={() => { setQuery(""); setDifficulty("all"); setCategory("all"); setOnlyFavorite(false); setOnlyFamiliar(false); }}
            className="mt-3 rounded-md bg-surface px-3.5 py-1.5 text-[12.5px] text-charcoal hover:bg-[#efefed]"
          >
            清空筛选
          </button>
        </div>
      )}

      <div className="min-w-0">
        {DIFFS.map((d) => {
          const items = filtered.filter((q) => (q.difficulty || "medium") === d.key);
          if (!items.length) return null;
          return (
            <section key={d.key} className="mb-5">
              <div className="mb-2 flex flex-wrap items-baseline gap-2">
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${BADGE[d.key]}`}>{d.label}</span>
                <span className="text-[12px] text-muted">{items.length} 题 · {d.hint}</span>
              </div>
              <div className="overflow-hidden rounded-lg border border-hairline bg-canvas">
                {items.map((q) => (
                  <QuestionRow
                    key={q.id}
                    question={q}
                    selected={q.id === selectedId}
                    onSelect={() => pick(q.id)}
                    onState={(patch) => {
                      if (requireLogin()) void setQuestionState(q.id, patch);
                    }}
                  />
                ))}
              </div>
            </section>
          );
        })}
      </div>

      {cardOpen && selected && (
        <MemoryCard
          question={selected}
          answerOpen={answerOpen}
          noteOpen={noteOpen}
          noteDraft={noteDraft}
          noteSaved={noteSaved}
          onClose={() => setCardOpen(false)}
          onRevealAnswer={() => setAnswerOpen(true)}
          onHideAnswer={() => setAnswerOpen(false)}
          onOpenNote={openNote}
          onHideNote={() => setNoteOpen(false)}
          onNoteDraft={setNoteDraft}
          onSaveNote={() => void saveNote()}
          onRate={(rating) => void rate(rating)}
          onPrev={goPrev}
          onNext={goNext}
          onSkill={() => navigate("/skills")}
        />
      )}

      {loginDialog}
    </div>
  );
}

function QuestionRow({
  question, selected, onSelect, onState,
}: {
  question: TruthQuestion;
  selected: boolean;
  onSelect: () => void;
  onState: (patch: { favorite?: boolean; familiar?: boolean }) => void;
}) {
  const diff = question.difficulty || "medium";
  const label = DIFFS.find((d) => d.key === diff)?.label || "进阶";
  return (
    <div
      onClick={onSelect}
      className={`flex cursor-pointer items-start gap-2 border-t border-hairline px-3.5 py-2.5 first:border-t-0 ${
        selected ? "bg-blue-light" : "hover:bg-[#fbfbfa]"
      }`}
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${BADGE[diff] || BADGE.medium}`}>{label}</span>
          <span className="text-[13.5px] leading-[1.55] text-ink">{question.question}</span>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px] text-muted">
          {question.note && <span className="inline-flex items-center gap-1"><Notebook size={11} /> 有笔记</span>}
          {question.tech_tags?.[0] && <span>{question.tech_tags[0]}</span>}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        <button
          onClick={(e) => { e.stopPropagation(); onState({ familiar: !question.familiar }); }}
          title={question.familiar ? "取消已熟悉" : "标记已熟悉"}
          className={`grid h-7 w-7 place-items-center rounded-full ${question.familiar ? "bg-green/10 text-green" : "text-muted hover:bg-surface hover:text-ink"}`}
        >
          <CheckCircle size={14} weight={question.familiar ? "fill" : "regular"} />
        </button>
        <button
          onClick={(e) => { e.stopPropagation(); onState({ favorite: !question.favorite }); }}
          title={question.favorite ? "取消收藏" : "收藏"}
          className={`grid h-7 w-7 place-items-center rounded-full ${question.favorite ? "bg-blue-light text-blue" : "text-muted hover:bg-surface hover:text-ink"}`}
        >
          <BookmarkSimple size={14} weight={question.favorite ? "fill" : "regular"} />
        </button>
      </div>
    </div>
  );
}

function MemoryCard({
  question, answerOpen, noteOpen, noteDraft, noteSaved,
  onClose, onRevealAnswer, onHideAnswer, onOpenNote, onHideNote, onNoteDraft, onSaveNote,
  onRate, onPrev, onNext, onSkill,
}: {
  question: TruthQuestion;
  answerOpen: boolean;
  noteOpen: boolean;
  noteDraft: string;
  noteSaved: boolean;
  onClose: () => void;
  onRevealAnswer: () => void;
  onHideAnswer: () => void;
  onOpenNote: () => void;
  onHideNote: () => void;
  onNoteDraft: (value: string) => void;
  onSaveNote: () => void;
  onRate: (rating: "again" | "hard" | "good" | "easy") => void;
  onPrev: () => void;
  onNext: () => void;
  onSkill: () => void;
}) {
  const diff = question.difficulty || "medium";
  const label = DIFFS.find((d) => d.key === diff)?.label || "进阶";
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="记忆卡片"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88vh] w-[min(880px,100%)] flex-col overflow-hidden rounded-2xl border border-hairline bg-canvas shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-hairline px-5 py-3.5">
          <div className="flex items-center gap-2 text-[13px] font-semibold text-ink">
            <Sparkle size={15} className="text-blue" /> 记忆卡片
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden text-[11px] text-muted sm:inline">先回忆，再揭开</span>
            <button
              onClick={onClose}
              title="关闭（Esc）"
              className="grid h-8 w-8 place-items-center rounded-full text-muted hover:bg-surface hover:text-ink"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5">
          <div className="mb-3 flex flex-wrap gap-1.5">
            <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${BADGE[diff] || BADGE.medium}`}>{label}</span>
            {question.tech_tags?.[0] && <span className="rounded-full bg-surface px-2 py-0.5 text-[10.5px] text-slate">{question.tech_tags[0]}</span>}
            {question.favorite && <span className="rounded-full bg-surface px-2 py-0.5 text-[10.5px] text-slate">已收藏</span>}
            {question.familiar && <span className="rounded-full bg-green/10 px-2 py-0.5 text-[10.5px] text-green">已熟悉</span>}
          </div>

          <h2 className="mb-2.5 text-[19px] font-semibold leading-[1.5] text-ink">{question.question}</h2>
          <div className="mb-5 flex flex-wrap items-center gap-x-4 gap-y-1">
            <button onClick={onSkill} className="inline-flex items-center gap-1 text-[11px] text-muted hover:text-blue">
              对应技能：{question.tech_tags?.[0] || "技能库"} · 去技能库学习 →
            </button>
            {question.question_url && (
              <a
                href={question.question_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-[11px] text-muted hover:text-blue"
              >
                查看原题 ↗
              </a>
            )}
          </div>

          {answerOpen ? (
            <div className="mb-4 rounded-lg border border-hairline px-4 py-3.5">
              <div className="mb-2 flex items-center justify-between text-[11px] text-muted">
                <span>标准答案</span>
                <button onClick={onHideAnswer} className="text-blue hover:underline">收起</button>
              </div>
              <div className="text-[13.5px] leading-[1.85] text-charcoal">
                <MarkdownContent content={question.answer_ai} />
              </div>
            </div>
          ) : (
            <button
              onClick={onRevealAnswer}
              className="mb-4 flex w-full flex-col items-center justify-center rounded-lg border border-dashed border-hairline bg-surface px-4 py-10 text-center hover:border-blue/40"
            >
              <Lock size={20} className="mb-2 text-muted" />
              <span className="text-[11.5px] text-muted">先自己回忆，再揭答案</span>
              <span className="mt-1 text-[12.5px] font-medium text-blue">显示标准答案</span>
            </button>
          )}

          {noteOpen ? (
            <div className="rounded-lg border border-hairline px-4 py-3.5">
              <div className="mb-2 flex items-center justify-between text-[11px] text-muted">
                <span>我的笔记</span>
                <button onClick={onHideNote} className="text-blue hover:underline">收起</button>
              </div>
              <textarea
                value={noteDraft}
                onChange={(e) => onNoteDraft(e.target.value)}
                autoFocus
                placeholder="写下你的理解、口诀、面试官可能追问的点…"
                className="min-h-[120px] w-full resize-y rounded-md border border-hairline bg-canvas px-3 py-2 text-[13px] leading-6 text-ink outline-none focus:border-blue/50"
              />
              <div className="mt-2 flex items-center justify-between">
                <span className="text-[10.5px] text-muted">{noteSaved ? "已保存" : "笔记默认和答案一起遮住"}</span>
                <button onClick={onSaveNote} className="text-[11.5px] font-medium text-blue hover:underline">保存笔记</button>
              </div>
            </div>
          ) : (
            <button
              onClick={onOpenNote}
              className="mb-1 flex w-full flex-col items-center justify-center rounded-lg border border-dashed border-hairline bg-surface px-4 py-6 text-center hover:border-blue/40"
            >
              <Notebook size={20} className="mb-2 text-muted" />
              <span className="text-[11.5px] text-muted">{question.note ? "你有笔记，先试着回忆" : "还没有笔记"}</span>
              <span className="mt-1 text-[12.5px] font-medium text-blue">{question.note ? "显示我的笔记" : "写一条笔记"}</span>
            </button>
          )}
        </div>

        <div className="border-t border-hairline px-5 py-3">
          <div className="grid grid-cols-4 gap-1.5">
            {([
              ["again", "忘记", "明天"],
              ["hard", "模糊", "2 天"],
              ["good", "记得", "4 天"],
              ["easy", "简单", "7 天"],
            ] as const).map(([key, text, hint]) => (
              <button
                key={key}
                onClick={() => onRate(key)}
                disabled={!answerOpen}
                className="rounded-lg border border-hairline bg-canvas px-2 py-2 text-[12px] text-charcoal hover:bg-surface disabled:opacity-35"
              >
                {text}<span className="block text-[10px] text-muted">{hint}</span>
              </button>
            ))}
          </div>
          <div className="mt-2.5 flex items-center justify-between">
            <button onClick={onPrev} className="inline-flex items-center gap-1 text-[11.5px] text-slate hover:text-ink">
              <ArrowLeft size={13} /> 上一题
            </button>
            <span className="text-[10.5px] text-muted">揭答案后自评</span>
            <button onClick={onNext} className="inline-flex items-center gap-1 text-[11.5px] text-slate hover:text-ink">
              下一题 <ArrowRight size={13} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
