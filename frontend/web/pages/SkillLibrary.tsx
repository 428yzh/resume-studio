import { useEffect, useState, useMemo, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useSkillStore } from "@core/stores/skillStore";
import { useAuthStore } from "@core/stores/authStore";
import { loadLastUnit } from "@core/services/lastUnit";
import { DEMO_SKILLS } from "@core/demo/demoContent";
import { useLoginPrompt } from "@web/hooks/useLoginPrompt";
import ConfirmDialog from "@web/components/ConfirmDialog";
import LearningPanel from "@web/components/LearningPanel";
import KnowledgeGraph from "@web/components/KnowledgeGraph";
import SelfAssessmentSheet from "@web/components/SelfAssessmentSheet";
import SkillLens from "@web/components/SkillLens";
import CategoryBoard from "@web/components/CategoryBoard";
import { GridIcon } from "@web/components/EmptyIcons";
import { api } from "@core/api/client";
import { scoreLabel, evidenceLabel, skillCategoryOptions, type Skill, type GraphNode, type KnowledgeGraph as GraphData } from "@core/models/skill";
import type { Question } from "@core/models/quiz";
import { exportQuestionsToPDF } from "@core/services/pdfService";
import LoadingDots from "@web/components/LoadingDots";
import { useEntrance, entrance } from "@web/hooks/useEntrance";

function EditSkillModal({
  skill,
  onClose,
  onSave,
  categories,
}: {
  skill: Skill;
  onClose: () => void;
  onSave: (data: { name: string; category: string; notes: string }) => Promise<void>;
  categories: string[];
}) {
  const [name, setName] = useState(skill.name);
  const [category, setCategory] = useState(skill.category);
  const [notes, setNotes] = useState(skill.notes);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");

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
            <label className="text-xs text-muted block mb-1">备注</label>
            <textarea value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full border border-hairline rounded-lg px-3 py-2 text-sm outline-none focus:border-blue resize-none" rows={3} />
          </div>
        </div>
        {err && <p className="text-xs text-red bg-red/5 border border-red/20 rounded-lg px-3 py-2 mt-3">{err}</p>}
        <div className="flex justify-end gap-2 mt-5">
          <button onClick={onClose} className="bg-transparent text-ink border border-hairline rounded-full px-4 py-2 text-sm font-medium hover:bg-surface transition-colors">取消</button>
          <button
            onClick={async () => {
              setSaving(true);
              setErr("");
              try {
                await onSave({ name, category, notes });
              } catch (e) {
                // 改名与创建走同一套查重，409 在这里显示（否则保存按钮静默无反应）
                setErr((e as Error).message);
              } finally {
                setSaving(false);
              }
            }}
            disabled={saving}
            className="bg-blue text-white rounded-full px-4 py-2 text-sm font-medium hover:bg-blue/90 transition-colors disabled:opacity-50"
          >{saving ? "保存中…" : "保存"}</button>
        </div>
      </div>
    </div>
  );
}

export default function SkillLibrary() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const { promptLogin, loginDialog } = useLoginPrompt();
  const { skills, resources, questions, learningPlan, learningPlanSkillId, loading, fetchSkills, addSkill, updateSkill, deleteSkill, moveSkillToCategory, renameCategory, fetchResources, addResource, updateResource, deleteResource, fetchQuestions, addQuestion, updateQuestion, deleteQuestion, fetchLearningPlan, knowledgeGraph, graphSkillId, fetchGraph, generateGraph, saveSelfAssessment } = useSkillStore();
  const [sortMode, setSortMode] = useState<"recent" | "untested" | "category">("recent");
  // 「按分类」看板里手工新建的空分类：分类本身由 skill.category 派生，空分类只能本地存
  const [extraCats, setExtraCats] = useState<string[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [editingSkill, setEditingSkill] = useState<Skill | null>(null);
  const [expandedSkill, setExpandedSkill] = useState<number | null>(null);
  const [graphFor, setGraphFor] = useState<number | null>(null);
  // 知识图谱缩图放大：点列表里的圆不再直接进工作台，先看大图再决定
  const [previewSkill, setPreviewSkill] = useState<Skill | null>(null);
  /** 自测抽屉：在列表页就地评，不跳工作台 */
  const [assessSkill, setAssessSkill] = useState<Skill | null>(null);
  // 行里那颗图谱缩图要顶层节点才画得出来 —— 列表接口只给 graph_summary，展开才 GET /graph。
  // 每技能拉一次、按 id 缓存，失败的下次重试
  const [lensGraphs, setLensGraphs] = useState<Record<number, GraphData>>({});
  const lensAsked = useRef<Set<number>>(new Set());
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
  /** 展开区里点开的那一道题（id）；每题可看完整题干 + 选项 + 答案 */
  const [openQuestionId, setOpenQuestionId] = useState<number | null>(null);
  /** 默认只列 5 道，点「展开全部」看剩下的 */
  const [showAllQuestions, setShowAllQuestions] = useState(false);
  const [deleteResourceTarget, setDeleteResourceTarget] = useState<{ skillId: number; id: number; title: string } | null>(null);
  const [deleteQuestionTarget, setDeleteQuestionTarget] = useState<{ skillId: number; id: number; question: string } | null>(null);
  const [learningPanel, setLearningPanel] = useState<{
    open: boolean;
    skillId: number;
    skillName: string;
    step: { title: string; description: string; topics: string[]; stepNumber: number; estimated_hours: number; type?: string; nodeIds?: string[] };
    requiredLevel: string;
    /** 本单元分到的图谱块，从展开技能时拉到的树里切出来 */
    block: GraphNode[];
  } | null>(null);
  const { mounted } = useEntrance();

  useEffect(() => {
    if (!user) {
      // 游客：只展示示例卡片，不发请求（展开、编辑、生成图谱都要登录）
      useSkillStore.setState({ skills: DEMO_SKILLS, loading: false, error: null });
      return;
    }
    // 登录后清掉示例，换成账号里的真实数据
    if (useSkillStore.getState().skills.some((s) => s.id < 0)) {
      useSkillStore.setState({
        skills: [], resources: [], questions: [], learningPlan: null, knowledgeGraph: null,
      });
    }
    fetchSkills();
  }, [user, fetchSkills]);

  // 手工新建的空分类按用户隔离存本地；游客没有本地分类
  useEffect(() => {
    if (!user) { setExtraCats([]); return; }
    try {
      const raw = localStorage.getItem(`skillcats__u${user.id}`);
      setExtraCats(raw ? (JSON.parse(raw) as string[]) : []);
    } catch { setExtraCats([]); }
  }, [user]);

  /* 行里的图谱缩图：列表接口只给 graph_summary，树得按技能各拉一次（顶部 4-6 个点而已）。
     ponytail: 一人十几个技能 = 十几个并发 GET /graph，本地够用；真嫌慢再加一个只带
     顶层节点的列表接口，别现在动。 */
  useEffect(() => {
    if (!user) return;
    for (const s of skills) {
      if (!s.has_graph || s.id < 0 || lensAsked.current.has(s.id)) continue;
      lensAsked.current.add(s.id);
      api.get<GraphData>(`/api/skills/${s.id}/graph`)
        .then((g) => setLensGraphs((prev) => ({ ...prev, [s.id]: g })))
        .catch(() => { lensAsked.current.delete(s.id); });
    }
  }, [skills, user]);

  const filteredSkills = useMemo(() => {
    const list = [...skills];
    // 「已掌握比例」，没自测的当作 -1（单独一档）
    const ratio = (s: Skill) => {
      const g = s.graph_summary;
      if (!g || !g.total) return -1;
      return (g.mastered ?? 0) / g.total;
    };
    const time = (s: Skill) => new Date(s.updated_at || s.created_at).getTime() || 0;
    if (sortMode === "untested") {
      // 还没自测的：分母 0
      return list
        .filter((s) => ratio(s) < 0)
        .sort((a, b) => a.name.localeCompare(b.name, "zh"));
    }
    if (sortMode === "category") {
      return list.sort((a, b) => (a.category || "").localeCompare(b.category || "", "zh") || ratio(a) - ratio(b));
    }
    // 「最近更新」= 已生成图谱 或 已学习过（有学习计划 / 勾过完成单元）的技能
    return list
      .filter((s) => s.has_graph || s.has_plan)
      .sort((a, b) => time(b) - time(a));
  }, [skills, sortMode]);

  const allCategories = ["全部", ...new Set(skills.map((s) => s.category).filter(Boolean))];
  // 新建 / 编辑技能的分类选项：空技能库（刚注册）靠内置默认分类兜底，不能只有「全部」
  const categoryOptions = useMemo(() => skillCategoryOptions(skills.map((s) => s.category)), [skills]);

  // 「按分类」看板：分类名 = 技能上出现过的分类 ∪ 本地新建的空分类
  const categoryNames = useMemo(() => {
    const base = skills.map((s) => s.category || "未分类");
    return [...new Set([...base, ...extraCats])];
  }, [skills, extraCats]);
  const categoryGroups = useMemo(() => {
    const map = new Map<string, Skill[]>();
    for (const name of categoryNames) map.set(name, []);
    for (const s of skills) {
      const name = s.category || "未分类";
      if (!map.has(name)) map.set(name, []);
      map.get(name)!.push(s);
    }
    return [...map.entries()].map(([name, list]) => ({ name, skills: list }));
  }, [skills, categoryNames]);

  const saveExtraCats = (next: string[]) => {
    setExtraCats(next);
    if (user) localStorage.setItem(`skillcats__u${user.id}`, JSON.stringify(next));
  };
  const handleAddCategory = (name: string) => {
    if (!categoryNames.includes(name)) saveExtraCats([...extraCats, name]);
  };
  const handleRenameCategory = async (from: string, to: string) => {
    saveExtraCats(extraCats.map((c) => (c === from ? to : c)));
    try { await renameCategory(from, to); } catch { /* store 里已记错误 */ }
  };
  const handleMoveSkill = async (id: number, toCat: string) => {
    try { await moveSkillToCategory(id, toCat === "未分类" ? "" : toCat); } catch { /* store 里已记错误 */ }
  };
  const openSkillFromBoard = (s: Skill) => {
    if (!user) return promptLogin();
    navigate(`/skills/${s.id}`);
  };

  // 页头摘要和筛选计数都从这一份数出来（设计稿 .summary / .filter .n），别在 JSX 里各算一遍
  const noGraphCount = skills.filter((s) => !s.has_graph).length;
  // 分母按「已自测」算：没自测的子点既不算掌握也不算没掌握
  const coverAssessed = skills.reduce((a, s) => a + (s.graph_summary?.total ?? 0), 0);
  const coverAll = skills.reduce((a, s) => a + (s.graph_summary?.total_all ?? s.graph_summary?.total ?? 0), 0);
  const coverMastered = skills.reduce((a, s) => a + (s.graph_summary?.mastered ?? 0), 0);
  const coverVerified = skills.reduce((a, s) => a + (s.graph_summary?.tested ?? 0), 0);
  const scoredSkills = skills.filter((s) => s.graph_summary?.score != null);
  const avgScore = scoredSkills.length
    ? Math.round(scoredSkills.reduce((a, s) => a + (s.graph_summary?.score ?? 0), 0) / scoredSkills.length)
    : null;
  const masteredPct = coverAssessed ? Math.round((coverMastered / coverAssessed) * 100) : 0;
  const skillRatio = (s: Skill) => {
    const g = s.graph_summary;
    if (!g || !g.total) return -1;
    return (g.mastered ?? 0) / g.total;
  };
  // 继续学习：最后打开的单元没学完就回它；学完了就用该技能第一个没学完的单元
  const resumeTarget = (s: Skill) => {
    const last = loadLastUnit(user?.id, s.id);
    const done = s.graph_summary?.done_units ?? [];
    if (last && !done.includes(last.step)) return last;
    return s.graph_summary?.next_unit ?? null;
  };

  // 「最近在学」= 有图谱、最近动过的那个技能
  const recentSkill =
    [...skills]
      .filter((s) => s.has_graph)
      .sort(
        (a, b) =>
          new Date(b.updated_at || b.created_at).getTime() -
          new Date(a.updated_at || a.created_at).getTime(),
      )[0] ?? null;

  // 最近在学的技能学完了 → 按风险（掌握比例最低）换一个技能；都学完了 → 提示生成新图谱
  let focusSkill = recentSkill;
  let focusNext = recentSkill ? resumeTarget(recentSkill) : null;
  if (recentSkill && !focusNext) {
    const alt = skills
      .filter((s) => s.id !== recentSkill.id && s.has_graph && resumeTarget(s))
      .sort((a, b) => skillRatio(a) - skillRatio(b))[0];
    if (alt) {
      focusSkill = alt;
      focusNext = resumeTarget(alt);
    } else {
      const noGraph = skills.find((s) => !s.has_graph);
      if (noGraph) {
        focusSkill = noGraph;
        focusNext = null;
      }
    }
  }
  const focusNeedsGraph = !!focusSkill && !focusSkill.has_graph;
  const previewGraph = previewSkill
    ? (lensGraphs[previewSkill.id] ?? (graphSkillId === previewSkill.id ? knowledgeGraph : null))
    : null;
  const btnSecondary = "rounded-full border border-hairline bg-canvas px-[15px] py-2 text-[13px] text-ink transition-colors hover:border-[#dededb] hover:bg-surface active:scale-95";
  const btnPrimary = "rounded-full bg-blue px-[17px] py-[9px] text-[13.5px] font-semibold text-white transition-all hover:bg-blue/90 active:scale-95";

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

  const handleEdit = async (skill: Skill, data: { name: string; category: string; notes: string }) => {
    await updateSkill(skill.id, data);
    setEditingSkill(null);
  };

  const handleAddResourceFromTopic = async (skillId: number, title: string, url?: string) => {
    await addResource(skillId, { title, url: url || "", type: "article" });
  };

  const toggleExpand = async (skillId: number) => {
    if (!user) return promptLogin(); // 展开会拉资源/题目/图谱，都要账号
    if (expandedSkill === skillId) {
      setExpandedSkill(null);
      return;
    }
    setExpandedSkill(skillId);
    setOpenQuestionId(null);
    setShowAllQuestions(false);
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
    if (!user) return promptLogin();
    setGraphFor(skillId);
    await generateGraph(skillId);
    const g = useSkillStore.getState().knowledgeGraph;
    if (g) setLensGraphs((prev) => ({ ...prev, [skillId]: g }));
    setGraphFor(null);
  };

  // 缩图放大：优先用行里已经拉过的图，没有就单独取一次；不跳工作台
  const openGraphPreview = (skill: Skill) => {
    if (!user) return promptLogin();
    setPreviewSkill(skill);
    if (skill.has_graph && !lensGraphs[skill.id]) {
      api.get<GraphData>(`/api/skills/${skill.id}/graph`)
        .then((g) => setLensGraphs((prev) => ({ ...prev, [skill.id]: g })))
        .catch(() => { /* 预览里显示空态，不弹全局错误 */ });
    }
  };

  // 自测抽屉：图谱没拉过就先拉一次（列表行里的缩图通常已经拉过了）
  const openSelfAssessment = async (skill: Skill) => {
    if (!user) return promptLogin();
    if (!skill.has_graph) return navigate(`/skills/${skill.id}`);
    if (!lensGraphs[skill.id]) {
      try {
        const g = await api.get<GraphData>(`/api/skills/${skill.id}/graph`);
        setLensGraphs((prev) => ({ ...prev, [skill.id]: g }));
      } catch {
        return;
      }
    }
    setAssessSkill(skill);
  };


  return (
    <div className="page-shell">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 animate-fade-in">
        <div className="min-w-0">
          <div className="text-[12px] text-muted">学习区 / 技能库</div>
          <h1 className="mt-1.5 text-[26px] font-semibold leading-[1.15] tracking-[-.01em] text-ink">技能库</h1>
          <div className="mt-[7px] text-[13px] text-muted">
            {skills.length} 项技能
            {coverAssessed > 0 ? (
              <>
                {" "}· 已掌握{" "}
                <b className="font-semibold tabular-nums text-charcoal">{coverMastered}</b>/
                <b className="font-semibold tabular-nums text-charcoal">{coverAssessed}</b> 个已自测知识点
                <span className="text-[11.5px]">（共 {coverAll} 个）</span>
              </>
            ) : (
              <> · 还没自测</>
            )}
          </div>
        </div>
        <div className="flex items-center gap-2 pt-0.5">
          <button onClick={() => (user ? navigate("/feynman") : promptLogin())} className={btnSecondary}>
            费曼复习
          </button>
          <button onClick={() => (user ? setShowForm(!showForm) : promptLogin())} className={btnPrimary}>
            + 添加技能
          </button>
        </div>
      </div>

      {/* 摘要条：本周焦点放最前（带「继续学习」入口），其余是总量指标 */}
      {skills.length > 0 && (
        <div className="mt-[18px] grid grid-cols-2 gap-3 lg:grid-cols-4">
          {/* 1. 本周焦点 —— 直接给「继续学习 · 单元 N」 */}
          <div className="rounded-xl border border-blue/20 bg-blue-light/50 px-4 py-3">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] text-slate">最近在学</span>
              <button
                onClick={() => focusSkill && openGraphPreview(focusSkill)}
                disabled={!focusSkill}
                aria-label={focusSkill ? `放大 ${focusSkill.name} 的知识图谱` : "暂无知识图谱"}
                title={focusSkill ? "点击放大知识图谱" : "先给一个技能生成图谱"}
                className={`lens shrink-0 ${focusSkill ? "" : "lens-empty"}`}
              >
                {focusSkill && lensGraphs[focusSkill.id]?.nodes?.length
                  ? <SkillLens nodes={lensGraphs[focusSkill.id].nodes} scores={lensGraphs[focusSkill.id].scores} />
                  : <span className="text-[13px] leading-none">{focusSkill ? "·" : "+"}</span>}
              </button>
            </div>
            <div className="mt-1 truncate text-[13px] font-semibold text-ink">
              {focusSkill?.name ?? "还没有知识图谱"}
            </div>
            <div className="mt-0.5 truncate text-[10.5px] text-muted">
              {focusSkill?.graph_summary
                ? focusSkill.graph_summary.total
                  ? `已掌握 ${focusSkill.graph_summary.mastered ?? 0}/${focusSkill.graph_summary.total} · 已验证 ${focusSkill.graph_summary.tested}`
                  : "还没自测"
                : "生成图谱并做一次自评"}
            </div>
            {focusSkill && focusNext ? (
              <button
                onClick={() => navigate(`/skills/${focusSkill.id}?unit=${focusNext.step}`)}
                className="mt-1.5 inline-flex max-w-full items-center gap-1 truncate rounded-full bg-blue px-2.5 py-1 text-[10.5px] font-semibold text-white hover:bg-blue/90"
              >
                继续学习 · 单元 {focusNext.step}
                <span className="truncate font-normal opacity-80">
                  {focusNext.title}
                </span>
              </button>
            ) : focusSkill ? (
              <button
                onClick={() => navigate(`/skills/${focusSkill.id}`)}
                className="mt-1.5 text-[10.5px] font-medium text-blue hover:underline"
              >
                {focusNeedsGraph ? "生成知识图谱 →" : "去工作台 →"}
              </button>
            ) : null}
          </div>

          <SummaryStat
            label="已掌握知识点"
            value={coverAssessed ? `${coverMastered}/${coverAssessed}` : "还没自测"}
            hint={coverAssessed ? `${masteredPct}% · 含自评，共 ${coverAll} 个` : `共 ${coverAll} 个知识点`}
          />
          <SummaryStat
            label="费曼已验证"
            value={coverAssessed ? `${coverVerified}/${coverAssessed}` : "—"}
            hint={avgScore == null ? "还没有出分的技能" : `出分技能平均 ${avgScore}`}
          />
          <SummaryStat label="技能数" value={`${skills.length}`} hint={`${noGraphCount} 个未生成图谱`} />
        </div>
      )}

      {/* Add form */}
      {showForm && (
        <div className="mt-[18px] mb-6 bg-canvas rounded-xl border border-hairline p-5 transition-all duration-200 hover:border-blue/20" style={entrance(mounted, 0.05)}>
          <h3 className="font-semibold text-sm text-ink mb-3">添加技能</h3>
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              placeholder="技能名称"
              className="h-10 min-w-[160px] flex-1 border border-hairline rounded-lg px-3 text-sm outline-none focus:border-blue transition-colors"
            />
            <select
              value={formData.category}
              onChange={(e) => setFormData({ ...formData, category: e.target.value })}
              aria-label="技能分类"
              className="h-10 w-[112px] shrink-0 border border-hairline rounded-lg px-3 text-sm outline-none focus:border-blue transition-colors bg-canvas"
            >
              {categoryOptions.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
            <input
              value={formData.notes}
              onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
              placeholder="备注（必填 · 出题依据）"
              title="写清这个技能具体指什么。出题时只有这段文字会作为技能语境传给 AI，歧义名（如 harness）尤其要写。"
              className="h-10 min-w-[220px] flex-[2] border border-hairline rounded-lg px-3 text-sm outline-none focus:border-blue transition-colors"
            />
            <button
              onClick={handleAdd}
              disabled={!formData.name.trim() || !formData.notes.trim()}
              className="h-10 shrink-0 inline-flex items-center bg-ink text-white rounded-full px-4 text-sm font-medium hover:bg-ink/90 transition-colors disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-ink"
            >
              确认添加
            </button>
          </div>
          {formError && (
            <p className="mt-3 text-xs text-red bg-red/5 border border-red/20 rounded-lg px-3 py-2">{formError}</p>
          )}
        </div>
      )}



      <div className="mt-[26px] flex flex-wrap items-center gap-2" style={entrance(mounted, 0.05)}>
        <span className="text-[11px] text-muted">排序</span>
        <div className="inline-flex rounded-full bg-surface p-1">
          {([
            ["recent", "最近更新"],
            ["category", "按分类"],
            ["untested", "还没自测"],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setSortMode(key)}
              className={`rounded-full px-2.5 py-1 text-[11.5px] transition-colors ${
                sortMode === key ? "bg-canvas font-medium text-ink shadow-sm" : "text-slate hover:text-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <span className="text-[11px] text-muted">{filteredSkills.length} 个技能</span>
      </div>

      {/* Loading */}
      {loading && (
        <div className="flex justify-center py-12">
          <LoadingDots />
        </div>
      )}

      {/* Empty state：v2 只有空状态有底色 */}
      {!loading && filteredSkills.length === 0 && (
        <div className="mx-auto mt-8 max-w-[560px] rounded-xl bg-surface px-8 py-[34px] text-center" style={entrance(mounted, 0.15)}>
          <GridIcon className="mx-auto mb-4 h-12 w-12" />
          <p className="text-[15px] font-semibold text-ink">
            {skills.length === 0 ? "技能库为空" : "这个排序下没有技能"}
          </p>
          <p className="mx-auto mt-2 max-w-[430px] text-[13px] leading-[1.65] text-slate text-pretty">
            {skills.length === 0
              ? "添加技能或从 JD 分析导入技能 —— 有知识图谱才能测出分数。"
              : "「最近更新」含生成过图谱或学过的（有计划 / 勾过完成）；「按分类」按分类分组；「还没自测」单独一档。"}
          </p>
          {skills.length === 0 ? (
            <button onClick={() => (user ? setShowForm(true) : promptLogin())} className={`mt-4 ${btnPrimary}`}>
              添加技能
            </button>
          ) : (
            <button onClick={() => setSortMode("untested")} className={`mt-4 ${btnSecondary}`}>
              看还没自测的
            </button>
          )}
        </div>
      )}

      {/* 「按分类」看板：两列分类，技能可拖拽换分类 */}
      {!loading && sortMode === "category" && (
        <CategoryBoard
          groups={categoryGroups}
          canEdit={!!user}
          onOpen={openSkillFromBoard}
          onRename={handleRenameCategory}
          onAdd={handleAddCategory}
          onMove={handleMoveSkill}
        />
      )}

      {/* 技能行：图谱缩图 + 名称/分类 + 自评 ｜ 覆盖条 ｜ 进入工作台 */}
      {!loading && sortMode !== "category" && filteredSkills.length > 0 && (
        <ul className="mt-4 border-t border-hairline" style={entrance(mounted, 0.1)}>
          {filteredSkills.map((skill, si) => {
            const open = expandedSkill === skill.id;
            const sum = skill.graph_summary ?? null;
            const lg = lensGraphs[skill.id];
            return (
              <li
                key={skill.id}
                data-testid="skill-card"
                style={{ opacity: 0, animation: `fade-in 0.3s ease-out ${0.12 + 0.04 * si}s forwards` }}
                className={`border-t border-hairline/60 first:border-t-0 ${open ? "rounded-lg bg-surface/70" : ""}`}
              >
                <div
                  onClick={() => toggleExpand(skill.id)}
                  className="grid cursor-pointer grid-cols-[minmax(0,1fr)_auto_30px_auto_auto] items-center gap-3 rounded-lg px-3 py-2.5 transition-colors hover:bg-surface"
                >
                  <div className="min-w-0">
                    <div className="truncate text-[15px] font-semibold text-ink" title={skill.notes || undefined}>
                      {skill.name}
                    </div>
                    {skill.category && (
                      <div className="truncate text-[10.5px] text-muted">{skill.category}</div>
                    )}
                  </div>

                  {skill.has_graph ? (
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void openSelfAssessment(skill);
                      }}
                      title="在侧边抽屉里一次过完熟悉度"
                      className="shrink-0 rounded-full border border-hairline bg-canvas px-2 py-0.5 text-[10.5px] text-slate transition-colors hover:text-ink"
                      aria-label={`${skill.name} 自评`}
                    >
                      自测
                    </button>
                  ) : (
                    <span />
                  )}

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!user) return promptLogin();
                      if (skill.has_graph) openGraphPreview(skill);
                      else navigate(`/skills/${skill.id}`);
                    }}
                    title={skill.has_graph ? "点击放大知识图谱" : "还没有知识图谱 —— 去工作台生成"}
                    aria-label={`查看 ${skill.name} 的知识图谱`}
                    className={`lens shrink-0 ${skill.has_graph ? "" : "lens-empty"}`}
                  >
                    {!skill.has_graph
                      ? <span className="text-[13px] leading-none">+</span>
                      : lg?.nodes?.length
                        ? <SkillLens nodes={lg.nodes} scores={lg.scores} />
                        : <span className="h-1.5 w-1.5 rounded-full bg-[#d6d5d1]" />}
                  </button>

                  <div className="flex min-w-[132px] flex-col items-end justify-center gap-0.5 max-[640px]:hidden">
                    <span className="text-[13px] font-semibold leading-none tabular-nums text-ink">
                      {!skill.has_graph ? "未生成图谱" : sum?.total ? `已掌握 ${sum.mastered ?? 0}/${sum.total}` : "还没自测"}
                    </span>
                    <span className="text-[9.5px] tabular-nums text-muted">
                      {!skill.has_graph
                        ? "打开工作台生成"
                        : sum?.total
                          ? `费曼已验证 ${sum.tested}/${sum.total}`
                          : `共 ${sum?.total_all ?? 0} 个知识点`}
                      {sum?.score != null ? ` · ${scoreLabel(sum.source)} ${sum.score}` : ""}
                    </span>
                  </div>

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!user) return promptLogin();
                      navigate(`/skills/${skill.id}`);
                    }}
                    className="shrink-0 whitespace-nowrap text-[11.5px] font-medium text-blue hover:underline"
                  >
                    打开工作台 →
                  </button>
                </div>
                {/* 详情跟在被点的那一行后面展开；图谱主体在工作台（A5 不重生成） */}
                {open && (() => {
                // 只在图谱确实属于当前技能时才渲染，否则展开 A 再展开 B 会闪出 A 的树
                const ownGraph = graphSkillId === skill.id ? knowledgeGraph : null;
                return (
                <div className="px-3 pb-6 pl-[46px] max-[560px]:pl-3">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 py-1.5">
                    {/* 分类不在展开区重复显示：列表行里已经有了 */}
                    <div className="ml-auto flex flex-wrap items-center gap-1">
                      {!skill.has_graph && (
                        <button
                          onClick={() => handleGenerateGraph(skill.id)}
                          disabled={graphFor === skill.id}
                          aria-label="生成图谱"
                          className="rounded-full border border-hairline bg-canvas px-3 py-1 text-[12.5px] text-ink transition-colors hover:bg-surface disabled:opacity-40"
                        >
                          {graphFor === skill.id ? "生成中…" : "生成图谱"}
                        </button>
                      )}
                      <button onClick={() => (user ? setEditingSkill(skill) : promptLogin())} aria-label="编辑技能" className="rounded-md px-2 py-1.5 text-[13px] text-slate transition-colors hover:bg-[#ebebe8] hover:text-ink">编辑</button>
                      <button onClick={() => (user ? setDeleteSkillTarget(skill.id) : promptLogin())} aria-label="删除技能" className="rounded-md px-2 py-1.5 text-[13px] text-red/85 transition-colors hover:bg-red/10 hover:text-red">删除</button>
                    </div>
                  </div>
                  <div className="mt-4">
                    <div className="mb-1.5 text-[12px] text-muted">备注</div>
                    <p className="max-w-[640px] text-[14px] leading-[1.7] text-charcoal text-pretty">{skill.notes || "—"}</p>
                  </div>
                  <div className="mt-4 grid grid-cols-1 gap-6 md:grid-cols-2">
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

                          {/* 学习路径（详细版在工作台） */}
                          <div className="md:col-span-2 mt-2 border-t border-hairline pt-4">
                            <div className="mb-3 flex items-center justify-between">
                              <h4 className="text-sm font-semibold text-ink">学习路径</h4>
                              <button
                                onClick={() => navigate(`/skills/${skill.id}`)}
                                className="text-xs text-blue hover:text-blue/80 font-medium"
                              >
                                去工作台学习 →
                              </button>
                            </div>
                            {learningPlanSkillId === skill.id && learningPlan ? (
                              <ol className="overflow-hidden rounded-lg border border-hairline bg-canvas">
                                {learningPlan.steps.map((step) => (
                                  <li key={step.step}>
                                    <button
                                      onClick={() => navigate(`/skills/${skill.id}`)}
                                      className="flex w-full items-center gap-3 border-t border-hairline px-3 py-2.5 text-left first:border-t-0 hover:bg-surface"
                                    >
                                      <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-hairline text-[11px] font-semibold tabular-nums text-muted">
                                        {step.step}
                                      </span>
                                      <span className="min-w-0 flex-1 truncate text-[13px] text-ink">{step.title}</span>
                                      {!!step.estimated_hours && (
                                        <span className="shrink-0 text-[10.5px] text-muted">约 {step.estimated_hours} 小时</span>
                                      )}
                                      <span className="text-[13px] leading-none text-[#c9c8c5]">›</span>
                                    </button>
                                  </li>
                                ))}
                              </ol>
                            ) : (
                              <p className="rounded-lg bg-surface px-3.5 py-2.5 text-[12.5px] text-slate">
                                {skill.has_graph
                                  ? "还没有学习计划。去工作台生成后，这里会列出每个单元。"
                                  : "先生成知识图谱 —— 学习计划是把图谱切分成单元得来的。"}
                              </p>
                            )}
                          </div>

                          {/* Quiz Platform Questions */}
                          <div className="md:col-span-2">
                            <div className="flex items-center justify-between mb-3">
                              <h4 className="text-sm font-semibold text-ink">AI 生成题目</h4>
                              {!!quizQs[skill.id]?.length && (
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
                              )}
                            </div>
                            {!quizQs[skill.id]?.length ? (
                              <p className="rounded-lg bg-surface px-3.5 py-2.5 text-[12.5px] text-slate">
                                {skill.has_graph
                                  ? "还没有 AI 生成题目。去工作台按学习单元出题后，这里会列出来。"
                                  : "先生成知识图谱 —— 出题是按图谱单元来的。"}
                              </p>
                            ) : (
                              <>
                                <div className="space-y-2">
                                  {quizQs[skill.id]
                                    .slice(0, showAllQuestions ? undefined : 5)
                                    .map((q) => {
                                      const openQ = openQuestionId === q.id;
                                      return (
                                        <div key={q.id} className="rounded-lg border border-hairline bg-canvas">
                                          <button
                                            onClick={() => setOpenQuestionId(openQ ? null : q.id)}
                                            aria-expanded={openQ}
                                            className="flex w-full items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-surface"
                                          >
                                            <span className="shrink-0 rounded-full bg-surface px-1.5 py-0.5 text-xs text-muted">
                                              {q.type === "single_choice" ? "单选" : q.type === "multi_choice" ? "多选" : "问答"}
                                            </span>
                                            <span className={`flex-1 text-sm text-charcoal ${openQ ? "" : "truncate"}`}>
                                              {q.question_text}
                                            </span>
                                            <span className="shrink-0 text-[11px] text-muted">{openQ ? "收起" : "展开"}</span>
                                          </button>
                                          {openQ && (
                                            <div className="space-y-2 border-t border-hairline px-3 py-2.5">
                                              {q.options.length > 0 && (
                                                <ul className="space-y-1">
                                                  {q.options.map((o) => (
                                                    <li key={o.key} className="text-[12.5px] leading-[1.6] text-slate">
                                                      <span className="mr-1.5 font-medium text-ink">{o.key}.</span>
                                                      {o.text}
                                                    </li>
                                                  ))}
                                                </ul>
                                              )}
                                              <div className="text-[12.5px] leading-[1.7] text-ink">
                                                <span className="mr-1.5 text-muted">答案</span>
                                                <span className="whitespace-pre-wrap">{q.correct_answer || "—"}</span>
                                              </div>
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })}
                                </div>
                                {quizQs[skill.id].length > 5 && (
                                  <button
                                    onClick={() => setShowAllQuestions((v) => !v)}
                                    className="mt-2 w-full rounded-lg py-1.5 text-xs text-blue transition-colors hover:bg-surface"
                                  >
                                    {showAllQuestions
                                      ? "收起"
                                      : `展开全部 ${quizQs[skill.id].length} 题（还有 ${quizQs[skill.id].length - 5} 题）`}
                                  </button>
                                )}
                              </>
                            )}
                          </div>

                        </div>
                        </div>
                );
                })()}
              </li>
            );
          })}
        </ul>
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
          categories={categoryOptions}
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
      {previewSkill && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-4"
          onClick={() => setPreviewSkill(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`${previewSkill.name} 的知识图谱`}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[88vh] w-[min(900px,100%)] overflow-y-auto rounded-2xl border border-hairline bg-canvas shadow-2xl"
          >
            <div className="flex items-start justify-between gap-4 border-b border-hairline px-5 py-3.5">
              <div className="min-w-0">
                <div className="truncate text-[14px] font-semibold text-ink">{previewSkill.name}</div>
                <div className="mt-0.5 text-[11px] text-muted">
                  {previewSkill.graph_summary?.score != null
                    ? `掌握 ${previewSkill.graph_summary.score} 分 · 覆盖 ${previewSkill.graph_summary.tested}/${previewSkill.graph_summary.total} 个子点`
                    : "还没有出分"}
                </div>
              </div>
              <button
                onClick={() => setPreviewSkill(null)}
                className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-muted hover:bg-surface hover:text-ink"
                aria-label="关闭"
              >
                ×
              </button>
            </div>
            {previewGraph ? (
              <div className="px-4 py-4">
                <KnowledgeGraph
                  nodes={previewGraph.nodes}
                  scores={previewGraph.scores ?? {}}
                  selfAssessment={previewGraph.self_assessment ?? {}}
                />
              </div>
            ) : (
              <div className="flex min-h-[300px] flex-col items-center justify-center gap-3 px-6 py-10 text-center">
                <LoadingDots />
                <p className="text-[12px] text-muted">图谱加载中；如果一直没有，请去工作台查看。</p>
              </div>
            )}
            <div className="flex items-center justify-between border-t border-hairline px-5 py-3">
              <span className="text-[10.5px] text-muted">这里只预览，不改数据。</span>
              <button
                onClick={() => navigate(`/skills/${previewSkill.id}`)}
                className="rounded-full bg-blue px-4 py-1.5 text-[12px] font-semibold text-white hover:bg-blue/90"
              >
                打开工作台 →
              </button>
            </div>
          </div>
        </div>
      )}

      {assessSkill && lensGraphs[assessSkill.id] && (
        <SelfAssessmentSheet
          skillName={assessSkill.name}
          graph={lensGraphs[assessSkill.id]}
          onSave={async (ratings) => {
            await saveSelfAssessment(assessSkill.id, ratings);
            const g = await api.get<GraphData>(`/api/skills/${assessSkill.id}/graph`);
            setLensGraphs((prev) => ({ ...prev, [assessSkill.id]: g }));
          }}
          onClose={() => setAssessSkill(null)}
        />
      )}

      {loginDialog}
    </div>
  );
}

function SummaryStat({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rounded-xl border border-hairline bg-canvas px-4 py-3">
      <div className="text-[10.5px] text-muted">{label}</div>
      <div className="mt-1.5 truncate text-[21px] font-semibold leading-none tabular-nums text-ink">{value}</div>
      <div className="mt-1.5 truncate text-[10.5px] text-muted">{hint}</div>
    </div>
  );
}
