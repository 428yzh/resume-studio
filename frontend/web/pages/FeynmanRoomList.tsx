import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useFeynmanStore } from "@core/stores/feynmanStore";
import { useAuthStore } from "@core/stores/authStore";
import { api } from "@core/api/client";
import { DEMO_FEYNMAN_TOPICS, DEMO_SKILLS } from "@core/demo/demoContent";
import { useLoginPrompt } from "@web/hooks/useLoginPrompt";
import type { Skill } from "@core/models/skill";
import type { LearningPlan } from "@core/stores/skillStore";
import type { FeynmanTopicListItem } from "@core/models/feynman";
import { timeAgo } from "@core/services/feynmanRoom";
import { ArrowRight, BookOpen, Check, GraduationCap, Plus, Trash, X } from "@phosphor-icons/react";

export default function FeynmanRoomList() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  // 从单元讲解跳来时带 back=/skills/:id?unit=N，建房/进房都把它传下去，房间页才能返回单元
  const back = searchParams.get("back");
  const backQS = back ? `?back=${encodeURIComponent(back)}` : "";
  const user = useAuthStore((s) => s.user);
  const { promptLogin, loginDialog } = useLoginPrompt();
  const { topics, loading, fetchTopics, createTopic, deleteTopic } = useFeynmanStore();

  const [skills, setSkills] = useState<Skill[]>([]);
  const [selectedSkillId, setSelectedSkillId] = useState<number | null>(null);
  const [planSteps, setPlanSteps] = useState<LearningPlan["steps"]>([]);
  const [selectedUnit, setSelectedUnit] = useState<number | null>(null);
  const [planLoading, setPlanLoading] = useState(false);
  const [creating, setCreating] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);

  useEffect(() => {
    if (!user) {
      // 游客：只读示例房间，不发请求（建房间 / 删除都要登录）
      useFeynmanStore.setState({ topics: DEMO_FEYNMAN_TOPICS, loading: false, error: null });
      setSkills(DEMO_SKILLS);
      return;
    }
    if (useFeynmanStore.getState().topics.some((t) => t.id < 0)) {
      useFeynmanStore.setState({ topics: [] });
    }
    fetchTopics();
    api.get<Skill[]>("/api/skills").then(setSkills).catch(() => {});
  }, [user, fetchTopics]);

  const skillNames = useMemo(() => new Map(skills.map((s) => [s.id, s.name])), [skills]);
  const active = topics.filter((t) => t.status !== "completed");
  const completed = topics.filter((t) => t.status === "completed");

  const pickSkill = async (skill: Skill) => {
    if (!skill.has_graph) return;
    setSelectedSkillId(skill.id);
    setSelectedUnit(null);
    setPlanSteps([]);
    if (!user) return;
    setPlanLoading(true);
    try {
      const plan = await api.get<LearningPlan | null>(`/api/skills/${skill.id}/learning-plan`);
      setPlanSteps(plan?.steps ?? []);
    } catch {
      setPlanSteps([]);
    } finally {
      setPlanLoading(false);
    }
  };

  const handleCreate = async () => {
    if (!user) return promptLogin();
    if (!selectedSkillId) return;
    const skill = skills.find((s) => s.id === selectedSkillId);
    const unit = planSteps.find((s) => s.step === selectedUnit);
    const unitIds = unit?.node_ids ?? [];
    const sameUnit = (ids: string[]) =>
      ids.length === unitIds.length && ids.every((id) => unitIds.includes(id));
    const existing = unit && unitIds.length
      ? topics.find((t) => t.skill_id === selectedSkillId && sameUnit(t.topic_ids ?? []))
      : null;
    if (existing) {
      navigate(`/feynman/${existing.id}${backQS}`);
      return;
    }
    setCreating(true);
    try {
      const topic = await createTopic({
        skill_id: selectedSkillId,
        node_ids: unitIds.length ? unitIds : undefined,
        name: unit && skill ? `${skill.name}·${unit.title}` : undefined,
      });
      navigate(`/feynman/${topic.id}${backQS}`);
    } catch {
      setCreating(false);
    }
  };

  const handleDelete = async (id: number) => {
    if (!user) return promptLogin();
    setDeletingId(id);
    setConfirmDelete(null);
    try {
      await deleteTopic(id);
    } catch {
      // ignore
    } finally {
      setDeletingId(null);
    }
  };

  const renderGroup = (title: string, items: FeynmanTopicListItem[]) =>
    items.length > 0 && (
      <section className="mb-6">
        <div className="mb-2 flex items-baseline gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-muted">{title}</h3>
          <span className="text-xs text-muted">{items.length}</span>
        </div>
        <div className="overflow-hidden rounded-xl border border-hairline bg-canvas">
          {items.map((t) => (
            <div
              key={t.id}
              className="group flex items-center gap-3 border-b border-hairline px-4 py-3.5 last:border-b-0 transition-colors hover:bg-surface/50"
            >
              <div className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg bg-surface text-slate">
                <BookOpen size={16} />
              </div>

              <button
                onClick={() => navigate(`/feynman/${t.id}${backQS}`)}
                className="min-w-0 flex-1 text-left"
                title={t.status === "completed" ? "查看" : "继续讲解"}
              >
                <div className="flex items-center gap-2">
                  <span className="truncate text-sm font-medium text-ink">{t.name}</span>
                  {t.has_problems && (
                    <span className="flex-shrink-0 rounded-full bg-amber/10 px-2 py-0.5 text-[10px] font-medium text-amber">
                      有未解决的点
                    </span>
                  )}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                  <span className="rounded-full bg-surface px-2 py-0.5">
                    {t.skill_id ? `技能库 · ${skillNames.get(t.skill_id) || "技能"}` : "手动主题"}
                  </span>
                  <span>{t.total_messages} 条消息</span>
                  <span>·</span>
                  <span>{timeAgo(t.updated_at)}</span>
                </div>
              </button>

              <span
                className={`flex-shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                  t.status === "completed" ? "bg-surface text-muted" : "bg-blue-light text-blue"
                }`}
              >
                {t.status === "completed" ? "已完成" : "进行中"}
              </span>

              <div className="flex flex-shrink-0 items-center gap-0.5">
                <button
                  onClick={() => navigate(`/feynman/${t.id}${backQS}`)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-slate transition-all duration-200 hover:bg-blue/5 hover:text-blue active:scale-90"
                  title={t.status === "completed" ? "查看" : "继续讲解"}
                >
                  <ArrowRight size={16} />
                </button>
                {confirmDelete === t.id ? (
                  <>
                    <button
                      onClick={() => handleDelete(t.id)}
                      disabled={deletingId === t.id}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-red transition-all duration-200 hover:bg-red/5 active:scale-90 disabled:opacity-50"
                      title="确认删除"
                    >
                      {deletingId === t.id ? <span className="h-3 w-3 animate-spin rounded-full border-2 border-red/30 border-t-red" /> : <Check size={16} />}
                    </button>
                    <button
                      onClick={() => setConfirmDelete(null)}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-slate transition-all duration-200 hover:bg-surface hover:text-ink active:scale-90"
                      title="取消"
                    >
                      <X size={16} />
                    </button>
                  </>
                ) : (
                  <button
                    onClick={() => (user ? setConfirmDelete(t.id) : promptLogin())}
                    className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-all duration-200 hover:bg-red/5 hover:text-red active:scale-90"
                    title="删除"
                  >
                    <Trash size={16} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>
    );

  return (
    <div className="page-shell">
      <header className="mb-7 animate-fade-in">
        <div className="text-[12px] text-muted">学习区 / 费曼学习</div>
        <h1 className="mt-1.5 text-[26px] font-semibold leading-[1.15] tracking-[-.01em] text-ink">费曼学习房间</h1>
        <p className="mt-[7px] text-[13px] text-muted">用自己的话讲一遍。房间会追问没讲清的地方，你想清楚再答。</p>
      </header>

      <section className="mb-8 animate-fade-in-up rounded-xl border border-hairline bg-canvas p-6">
        <div className="mb-4 flex flex-wrap items-baseline gap-x-2">
          <h3 className="text-sm font-semibold text-ink">新房间</h3>
          <span className="text-xs text-muted">一个单元一个房间：先选技能，再选单元。</span>
        </div>

        {skills.length > 0 ? (
          <div className="flex max-h-40 flex-wrap gap-2 overflow-y-auto pr-1">
            {skills.map((s) => {
              const isActive = selectedSkillId === s.id;
              return (
                <button
                  key={s.id}
                  onClick={() => pickSkill(s)}
                  disabled={!s.has_graph}
                  title={s.has_graph ? undefined : "这个技能还没有知识图谱，先生成图谱"}
                  className={`rounded-full border px-3 py-1.5 text-xs transition-colors active:scale-95 ${
                    isActive
                      ? "border-blue bg-blue text-white"
                      : s.has_graph
                        ? "border-hairline bg-canvas text-slate hover:border-blue/40 hover:text-ink"
                        : "cursor-not-allowed border-hairline bg-canvas text-muted opacity-60"
                  }`}
                >
                  {s.name}
                </button>
              );
            })}
          </div>
        ) : (
          <p className="text-xs text-muted">技能库还是空的：先去技能库建一个技能并生成知识图谱。</p>
        )}

        {selectedSkillId && (
          <div className="mt-4">
            {planLoading ? (
              <p className="text-xs text-muted">读取学习单元…</p>
            ) : planSteps.length > 0 ? (
              <>
                <p className="mb-2 text-xs text-muted">选一个单元（一个单元一个房间）</p>
                <div className="flex max-h-32 flex-wrap gap-2 overflow-y-auto pr-1">
                  {planSteps.map((s) => {
                    const activeUnit = selectedUnit === s.step;
                    return (
                      <button
                        key={s.step}
                        onClick={() => setSelectedUnit(s.step)}
                        className={`rounded-full border px-3 py-1.5 text-xs transition-colors active:scale-95 ${
                          activeUnit
                            ? "border-blue bg-blue text-white"
                            : "border-hairline bg-canvas text-slate hover:border-blue/40 hover:text-ink"
                        }`}
                      >
                        单元 {s.step} · {s.title}
                      </button>
                    );
                  })}
                </div>
              </>
            ) : (
              <p className="text-xs text-muted">
                这个技能还没有学习单元，将按整个技能建一个房间。
              </p>
            )}
          </div>
        )}

        <div className="mt-4 flex items-center justify-end">
          <button
            onClick={handleCreate}
            disabled={!selectedSkillId || creating || planLoading || (planSteps.length > 0 && !selectedUnit)}
            className="flex flex-shrink-0 items-center gap-1.5 rounded-full bg-blue px-5 py-2 text-sm font-semibold text-white transition-all duration-200 hover:bg-blue/90 active:scale-95 disabled:opacity-40"
          >
            <Plus size={14} />
            {creating ? "创建中…" : "创建房间"}
          </button>
        </div>
      </section>

      {loading && topics.length === 0 ? (
        <div className="animate-pulse overflow-hidden rounded-xl border border-hairline bg-canvas">
          {Array.from({ length: 2 }).map((_, i) => (
            <div key={i} className="flex items-center gap-3 border-b border-hairline px-4 py-3.5 last:border-b-0">
              <div className="h-8 w-8 rounded-lg bg-hairline" />
              <div className="flex-1">
                <div className="h-4 w-40 rounded bg-hairline" />
                <div className="mt-1.5 h-3 w-24 rounded bg-hairline" />
              </div>
            </div>
          ))}
        </div>
      ) : topics.length === 0 ? (
        <div className="animate-fade-in-up rounded-xl border border-hairline bg-canvas p-14 text-center">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-surface">
            <GraduationCap size={24} className="text-muted" />
          </div>
          <h3 className="mb-1 text-base font-semibold text-ink">还没有学习房间</h3>
          <p className="text-sm text-muted">选一个主题，用自己的话讲第一遍。</p>
        </div>
      ) : (
        <div className="animate-fade-in-up">
          {renderGroup("进行中", active)}
          {renderGroup("已完成", completed)}
        </div>
      )}
      {loginDialog}
    </div>
  );
}
