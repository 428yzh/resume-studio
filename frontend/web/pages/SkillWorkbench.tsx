import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useSkillStore, type LearningPlan } from "@core/stores/skillStore";
import { useAuthStore } from "@core/stores/authStore";
import { listUserTopicsForSkill } from "@core/services/userTopics";
import { saveLastUnit } from "@core/services/lastUnit";
import { setStudyFocus, clearStudyFocus } from "@core/services/studyFocus";
import KnowledgeGraph, { coverageOf } from "@web/components/KnowledgeGraph";
import LearningPanel from "@web/components/LearningPanel";
import WorkbenchLearningPath from "@web/components/WorkbenchLearningPath";
import LoadingDots from "@web/components/LoadingDots";
import ElapsedTime from "@web/components/ElapsedTime";
import { findNodes, tierOf, scoreLabel, evidenceLabel, type GraphNode } from "@core/models/skill";

/* 技能工作台（设计 4.2，结论 24 的第二层；2026-10-27 v2 重排：单列 + 24/24 分区节奏）。
   分数摘要一行 → 知识图谱（分数装在节点上）→ 学习路径；单元学习面板保持在页内（结论 25），不拆独立路由。
   A5：**没有「重新生成图谱」按钮** —— 节点 id 是分数落点和笔记归属的锚，重生成会把它们全冲掉。 */

type Step = LearningPlan["steps"][number];

/** 单元分 = 该单元覆盖的顶层节点分的平均（设计 4.2 的算例：单元 3 = (90+15)/2 = 53） */
function unitTops(nodes: GraphNode[] | null, step: Step): GraphNode[] {
  return nodes && step.node_ids?.length ? findNodes(nodes, step.node_ids) : [];
}

/** 子点 → 它所属的顶层主题 id（学习计划 step.node_ids 存的是顶层） */
function topNodeIdOf(nodes: GraphNode[] | null, id: string): string | null {
  for (const n of nodes ?? []) {
    if (n.id === id) return n.id;
    if (topNodeIdOf(n.children ?? [], id)) return n.id;
  }
  return null;
}

export default function SkillWorkbench() {
  const { id } = useParams();
  const skillId = Number(id);
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const focusNodeId = searchParams.get("focus");
  const weakPoint = searchParams.get("weak") || "";
  const weakDimension = searchParams.get("dim") || "";
  const weakRoom = searchParams.get("room") || "";
  const [weakDismissed, setWeakDismissed] = useState(false);
  const [chatSignal, setChatSignal] = useState(0);
  const [addTopicSignal, setAddTopicSignal] = useState(0);
  const {
    skills, fetchSkills, loading,
    knowledgeGraph, graphSkillId, fetchGraph, generateGraph, loadingGraph,
    learningPlan, learningPlanSkillId, fetchLearningPlan, generateLearningPlan, loadingPlan, planStartedAt,
    addResource, saveSelfAssessment,
  } = useSkillStore();

  const [level, setLevel] = useState("熟悉");
  const user = useAuthStore((s) => s.user);
  const [extTopics, setExtTopics] = useState<{ unitKey: string; titles: string[] }[]>([]);
  const [panel, setPanel] = useState<{
    open: boolean;
    step: { title: string; description: string; topics: string[]; stepNumber: number; estimated_hours: number; type?: string; nodeIds?: string[] };
    focusNodeId?: string;
    focusTopic?: string;
  } | null>(null);
  const autoOpened = useRef(false);
  /** 已经按 URL 的 ?unit= 自动打开过的值，避免同一单元重复打开 / 被便签参数变化拽回 */
  const lastAutoUnit = useRef<string | null>(null);
  const noteParam = searchParams.get("note") || undefined;

  useEffect(() => {
    if (!skills.length) void fetchSkills();
  }, []);

  useEffect(() => {
    if (!Number.isFinite(skillId)) return;
    void fetchGraph(skillId);
    void fetchLearningPlan(skillId);
  }, [skillId]);

  const skill = skills.find((s) => s.id === skillId);
  const graph = graphSkillId === skillId ? knowledgeGraph : null;
  const graphLoaded = graphSkillId === skillId;
  const plan = learningPlanSkillId === skillId ? learningPlan : null;
  const summary = skill?.graph_summary ?? null;

  // 学习计时归属：本页默认算到「技能」，单元面板打开时会覆盖成「单元」
  useEffect(() => {
    if (!skill) return;
    const path = `/skills/${skillId}`;
    setStudyFocus({ path, key: `skill:${skillId}`, label: skill.name });
    return () => clearStudyFocus(path);
  }, [skill?.id, skill?.name, skillId]);

  const openUnit = (step: Step, focusId?: string, focusTopic?: string, keepUrl = false) => {
    // 记住最后打开的单元：「继续学习」优先回这里
    saveLastUnit(user?.id, skillId, { step: step.step, title: step.title });
    if (!keepUrl) {
      lastAutoUnit.current = String(step.step);
      // 手动切单元后清掉 ?unit / ?focus / ?note，否则自动打开的 effect 会把面板拽回 URL 指向的单元
      if (searchParams.get("unit") || searchParams.get("focus") || searchParams.get("note")) {
        const next = new URLSearchParams(searchParams);
        next.delete("unit");
        next.delete("focus");
        next.delete("note");
        setSearchParams(next, { replace: true });
      }
    }
    setPanel({
      open: true,
      step: {
        title: step.title,
        description: step.description,
        topics: step.topics || [],
        stepNumber: step.step,
        estimated_hours: step.estimated_hours,
        type: step.type,
        nodeIds: step.node_ids,
      },
      focusNodeId: focusId,
      focusTopic,
    });
  };

  /** 便签页路由同步：打开便签 → ?unit=<step>&note=<id>；返回单元讲解 → 去掉 note */
  const handleNoteChange = (noteId: string | null) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (noteId) {
        const stepNum = panel?.step.stepNumber;
        if (stepNum != null) {
          next.set("unit", String(stepNum));
          lastAutoUnit.current = String(stepNum);
        }
        next.set("note", noteId);
      } else {
        next.delete("note");
      }
      return next;
    }, { replace: true });
  };

  /* 自加主题按单元归属，工作台图谱下方列「扩展内容」；面板关掉后刷新一次（面板里可能刚加过） */
  useEffect(() => {
    if (!plan) return;
    setExtTopics(listUserTopicsForSkill(user?.id, skillId));
  }, [user?.id, skillId, plan, panel?.open]);

  const unitOfKey = (unitKey: string): Step | undefined =>
    plan?.steps.find((st) => {
      const canonical = st.node_ids?.length ? st.node_ids.join(",") : `step${st.step}`;
      // 兼容老 key（单元还没有 node_ids 时存的是 stepN）；也接受直接用 step 号
      return canonical === unitKey || `step${st.step}` === unitKey || String(st.step) === unitKey;
    });

  useEffect(() => {
    autoOpened.current = false;
    setWeakDismissed(false);
  }, [focusNodeId, skillId]);

  // 从技能库「继续学习 · 单元 N」/ 收藏问一问跳过来：?unit=<step 或 unit_key> 直接打开那个单元
  useEffect(() => {
    const unit = searchParams.get("unit");
    if (!unit || !plan || !graph?.nodes?.length) return;
    if (lastAutoUnit.current === unit) return;
    const step = unitOfKey(unit);
    if (!step) return;
    lastAutoUnit.current = unit;
    openUnit(step, undefined, undefined, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, plan, graph]);

  // 从费曼难点跳过来：找到该节点所属的学习单元，打开面板并自动点开子知识点
  useEffect(() => {
    if (!focusNodeId || autoOpened.current || !plan || !graph?.nodes?.length) return;
    const topId = topNodeIdOf(graph.nodes, focusNodeId);
    if (!topId) return;
    const step = plan.steps.find((st) => st.node_ids?.includes(topId));
    if (!step) return;
    autoOpened.current = true;
    openUnit(step, focusNodeId);
  }, [focusNodeId, plan, graph]);

  if (!skill) {
    return (
      <div className="py-20 text-center">
        {loading ? <LoadingDots /> : (
          <>
            <p className="text-slate">技能不存在</p>
            <Link to="/skills" className="text-sm text-blue hover:underline">返回技能库</Link>
          </>
        )}
      </div>
    );
  }

  const nextUnit = plan?.steps.find((st) => unitTops(graph?.nodes ?? null, st).every((n) => graph?.scores?.[n.id]?.score == null)) ?? plan?.steps[0];
  // 已掌握含自评、费曼已验证只认客观证据 —— 与后端 _graph_summary 同口径
  const prog = graph ? coverageOf(graph.nodes, graph.scores ?? {}, graph.self_assessment ?? {}) : null;

  const btnSecondary = "rounded-full border border-hairline bg-canvas px-[15px] py-2 text-[13px] text-ink transition-colors hover:border-[#dededb] hover:bg-surface active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed";
  const btnPrimary = "rounded-full bg-blue px-[17px] py-[9px] text-[13.5px] font-semibold text-white transition-all hover:bg-blue/90 active:scale-95 disabled:opacity-40 disabled:cursor-not-allowed";

  return (
    <div className="page-shell animate-fade-in">
      <button
        onClick={() => navigate("/skills")}
        className="inline-flex items-center gap-1 text-[12.5px] text-slate transition-all hover:text-ink hover:gap-1.5 active:scale-95"
      >
        ← 技能库
      </button>

      {/* Header */}
      <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex flex-wrap items-center gap-2.5 text-[26px] font-semibold leading-[1.15] tracking-[-.01em] text-ink">
            {skill.name}
            {graphLoaded && prog && (
              <span className="whitespace-nowrap text-[12.5px] font-medium text-slate">
                {prog.total === 0 ? "还没有进度" : `已掌握 ${prog.mastered}/${prog.total}`}
              </span>
            )}
          </h1>
          {/* 自评已删（2026-10-27）：只留分类，掌握分就在下方的摘要行里 */}
          <div className="mt-[7px] text-[13px] text-muted">{skill.category || "未分类"}</div>
        </div>
        <div className="flex items-center gap-2 pt-0.5">
          <button onClick={() => navigate("/feynman")} className={btnSecondary}>
            费曼讲一讲
          </button>
          {plan && nextUnit && (
            <button onClick={() => openUnit(nextUnit)} className={btnPrimary}>
              继续学习 · 单元 {nextUnit.step}
            </button>
          )}
        </div>
      </div>

      {!graphLoaded ? (
        <div className="py-20 text-center"><LoadingDots /></div>
      ) : !graph ? (
        /* 无图谱：唯一保留底色的盒子（v2 空状态规范） */
        <div className="mx-auto mt-8 max-w-[560px] rounded-xl bg-surface px-8 py-[34px] text-center">
          <p className="text-[15px] font-semibold text-ink">这个技能还没有知识图谱</p>
          <p className="mx-auto mt-2 max-w-[430px] text-[13px] leading-[1.65] text-slate text-pretty">
            图谱是分数和学习单元的底子 —— AI 会按技能备注生成一棵知识点树，之后每一次作答都落在这棵树上。
          </p>
          <div className="mt-4 flex items-center justify-center gap-2">
            <button onClick={() => generateGraph(skill.id)} disabled={loadingGraph} className={btnPrimary}>
              {loadingGraph ? "生成中…" : "生成图谱"}
            </button>
          </div>
          <p className="mt-2.5 text-[11.5px] text-muted">大约十几秒，生成完自动展开。</p>
        </div>
      ) : (
        <>
          {/* 摘要：已掌握（含自评） + 费曼已验证（只认客观证据）。分母 = 已自评 */}
          {prog && prog.total > 0 && (
            <div className="mt-[22px] flex flex-wrap items-baseline gap-x-2.5 gap-y-1.5 text-[13px] text-slate">
              <span className="text-[24px] font-semibold leading-none tabular-nums text-ink">
                {prog.mastered}
                <span className="text-[13px] font-medium text-muted">/{prog.total}</span>
              </span>
              <span>已掌握</span>
              <span className="text-[#d4d3d0]">·</span>
              <span className="inline-flex items-baseline gap-2">
                <b className="font-semibold tabular-nums text-ink">{prog.pct}%</b>
                <span className="inline-block h-[5px] w-16 overflow-hidden rounded-[3px] bg-[#f1f0ee] align-middle">
                  <i
                    className="block h-full rounded-[3px] bg-gradient-to-r from-green to-[#57c49a]"
                    style={{ width: `${prog.pct}%` }}
                  />
                </span>
                <span className="text-muted">费曼已验证 {prog.verified}/{prog.total}</span>
              </span>
              {summary?.score != null && (
                <>
                  <span className="text-[#d4d3d0]">·</span>
                  <span>
                    {scoreLabel(summary.source)}{" "}
                    <b className="font-semibold tabular-nums text-ink">{summary.score}</b>
                    <span className="text-muted">
                      {" "}· {evidenceLabel(summary.source, summary.evidence_count)}
                    </span>
                  </span>
                </>
              )}
              {summary?.lowest && (
                <>
                  <span className="text-[#d4d3d0]">·</span>
                  <span>
                    最薄弱{" "}
                    <b className={`font-semibold ${tierOf(summary.lowest.score) === 1 ? "text-amber" : "text-ink"}`}>
                      {summary.lowest.title} {scoreLabel(summary.lowest.source)} {summary.lowest.score}
                    </b>
                  </span>
                </>
              )}
            </div>
          )}

          {/* 知识图谱：左干右枝，点叶片直接切自评 */}
          <section className="mt-6 border-t border-hairline pt-6">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-[18px] font-semibold tracking-[-.005em] text-ink">知识图谱</h2>
              <span className="text-[11.5px] text-muted">点叶片切换熟悉度 · 费曼讲清自动变实心</span>
            </div>
            <KnowledgeGraph
              nodes={graph.nodes}
              scores={graph.scores ?? {}}
              selfAssessment={graph.self_assessment ?? {}}
              onRate={(nodeId, level) => {
                void saveSelfAssessment(skillId, { [nodeId]: level });
              }}
              onGoFeynman={() => navigate("/feynman")}
            />
          </section>

          {/* 扩展内容：学习时自加的知识点（不在图谱里），点开直接看对应单元的深入讲解 */}
          {extTopics.length > 0 && (
            <section className="mt-6 border-t border-hairline pt-6">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-[18px] font-semibold tracking-[-.005em] text-ink">扩展内容</h2>
                <span className="text-[11.5px] text-muted">自己加的知识点 · 点开直接看深入讲解</span>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {extTopics.flatMap(({ unitKey, titles }) => {
                  const step = unitOfKey(unitKey);
                  return titles.map((title) => (
                    <button
                      key={`${unitKey}-${title}`}
                      onClick={() => { if (step) openUnit(step, undefined, title); }}
                      className="flex items-center justify-between gap-3 rounded-lg border border-hairline bg-canvas px-3.5 py-2.5 text-left transition-colors hover:border-blue hover:bg-blue-light/20"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-ink">{title}</span>
                        <span className="mt-0.5 block truncate text-[11px] text-muted">
                          {step?.title ?? unitKey}
                        </span>
                      </span>
                      <span className="shrink-0 text-xs font-medium text-blue">去学习 →</span>
                    </button>
                  ));
                })}
              </div>
            </section>
          )}

          {/* 学习路径 */}
          <section className="mt-6 border-t border-hairline pt-6">
            <div className="mb-3 flex items-center justify-between gap-3">
              <h2 className="text-[18px] font-semibold tracking-[-.005em] text-ink">学习路径</h2>
            </div>
            {plan ? (
              <WorkbenchLearningPath
                skill={skill}
                graph={graph}
                plan={plan}
                openUnit={openUnit}
              />
            ) : (
              <div className="mx-auto mt-2 max-w-[560px] rounded-xl bg-surface px-8 py-[34px] text-center">
                <p className="text-[15px] font-semibold text-ink">还没有学习单元</p>
                <p className="mx-auto mt-2 max-w-[430px] text-[13px] leading-[1.65] text-slate text-pretty">
                  按目标掌握程度，AI 会把图谱切成一节节的学习单元 —— 每个单元覆盖图谱的一块，学完就能测它。
                </p>
                <div className="mt-4 flex items-center justify-center gap-2">
                  <select
                    value={level}
                    onChange={(e) => setLevel(e.target.value)}
                    aria-label="目标掌握程度"
                    className="rounded-lg border border-hairline bg-canvas px-2.5 py-[7px] text-[13px] text-charcoal outline-none focus:border-blue"
                  >
                    <option value="了解">了解</option>
                    <option value="熟悉">熟悉</option>
                    <option value="精通">精通</option>
                  </select>
                  <button onClick={() => generateLearningPlan(skill.id, level)} disabled={loadingPlan} className={btnPrimary}>
                    {loadingPlan ? "生成中…" : "生成学习单元"}
                  </button>
                </div>
                <p className="mt-2.5 text-[11.5px] text-muted">
                  {loadingPlan
                    ? <>通常 30 秒内生成 · <ElapsedTime startedAt={planStartedAt} /> · 可切走后台等待。</>
                    : "通常 30 秒内生成，可以切走后台等待。"}
                </p>
              </div>
            )}
          </section>
        </>
      )}

      {/* 费曼未掌握点浮窗：跳过来只负责打开单元，具体问题在这里看 / 问 / 自加主题 */}
      {weakPoint && !weakDismissed && (
        <div className="fixed bottom-6 left-6 z-50 w-80 rounded-xl border border-amber/30 bg-canvas p-4 shadow-lg">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-amber">费曼未掌握点</p>
              {weakDimension && <p className="mt-0.5 text-[10px] text-muted">{weakDimension}</p>}
            </div>
            <button
              onClick={() => setWeakDismissed(true)}
              className="shrink-0 text-muted hover:text-ink"
              aria-label="关闭"
            >
              ×
            </button>
          </div>
          <p className="mt-2 text-xs leading-5 text-charcoal">{weakPoint}</p>
          <div className="mt-3 flex gap-2">
            <button
              onClick={() => {
                setPanel((p) => (p ? { ...p, open: true } : p));
                setChatSignal((n) => n + 1);
              }}
              className="rounded-full bg-blue px-3 py-1 text-xs font-semibold text-white hover:bg-blue/90"
            >
              问一问
            </button>
            <button
              onClick={() => {
                setPanel((p) => (p ? { ...p, open: true } : p));
                setAddTopicSignal((n) => n + 1);
              }}
              className="rounded-full border border-hairline px-3 py-1 text-xs text-charcoal hover:bg-surface"
            >
              + 自加主题
            </button>
            {weakRoom && (
              <button
                onClick={() => {
                  const back = encodeURIComponent(
                    `/skills/${skillId}${focusNodeId ? `?focus=${focusNodeId}` : ""}`,
                  );
                  navigate(`/feynman/${weakRoom}?back=${back}`);
                }}
                className="rounded-full border border-hairline px-3 py-1 text-xs text-charcoal hover:bg-surface"
              >
                返回房间
              </button>
            )}
          </div>
        </div>
      )}

      {panel && (
        <LearningPanel
          open={panel.open}
          skillName={skill.name}
          skillId={skill.id}
          step={panel.step}
          requiredLevel={plan?.required_level ?? "熟悉"}
          stepType={panel.step.type}
          block={graph && panel.step.nodeIds?.length ? findNodes(graph.nodes, panel.step.nodeIds) : []}
          chatSignal={chatSignal}
          addTopicSignal={addTopicSignal}
          initialTopic={panel.focusTopic}
          initialNoteId={noteParam}
          onNoteChange={handleNoteChange}
          // 只关动画不卸载：后台生成中的讲解请求继续（跟技能库同一个模式）
          onClose={() => {
            setPanel((p) => (p ? { ...p, open: false } : p));
            lastAutoUnit.current = null;
            if (searchParams.get("unit") || searchParams.get("focus") || searchParams.get("note")) {
              const next = new URLSearchParams(searchParams);
              next.delete("unit");
              next.delete("focus");
              next.delete("note");
              setSearchParams(next, { replace: true });
            }
          }}
          onAddResource={(title, url) => addResource(skill.id, { title, url: url || "", type: "article" })}
        />
      )}
    </div>
  );
}
