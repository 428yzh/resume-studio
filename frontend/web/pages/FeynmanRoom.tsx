import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import { useFeynmanStore } from "@core/stores/feynmanStore";
import { useAuthStore } from "@core/stores/authStore";
import { DEMO_FEYNMAN_ROOM } from "@core/demo/demoContent";
import { useLoginPrompt } from "@web/hooks/useLoginPrompt";
import type {
  FeynmanAction,
  FeynmanPoint,
  FeynmanProblem,
  RubricEvidence,
} from "@core/models/feynman";
import { ACTION_LABELS, RUBRIC_DIMENSIONS } from "@core/models/feynman";
import type { Skill } from "@core/models/skill";
import type { LearningPlan } from "@core/stores/skillStore";
import { api } from "@core/api/client";
import { buildRounds, unitKeyForTopic } from "@core/services/feynmanRoom";
import { setStudyFocus, clearStudyFocus } from "@core/services/studyFocus";
import MarkdownContent from "@web/components/MarkdownContent";
import UnitAskDrawer from "@web/components/UnitAskDrawer";
import LoadingDots from "@web/components/LoadingDots";
import AppTour from "@web/components/AppTour";
import {
  ArrowLeft,
  CaretDown,
  ChatCircleDots,
  Check,
  CheckCircle,
  Download,
  PaperPlaneRight,
  Plus,
  PresentationChart,
  Sparkle,
  TreeStructure,
} from "@phosphor-icons/react";

export default function FeynmanRoom() {
  const { id } = useParams<{ id: string }>();
  const roomId = Number(id);
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const { promptLogin, loginDialog } = useLoginPrompt();

  // 房间隔离：只订阅当前房间的聊天状态，其他房间的流式/消息互不影响
  const currentTopic = useFeynmanStore((s) => (s.rooms[roomId]?.topic ?? null));
  const [searchParams] = useSearchParams();
  // 从单元讲解跳来时带返回路径；返回箭头优先回单元
  const back = searchParams.get("back");
  const goBack = () => navigate(back || "/feynman");
  const streamingContent = useFeynmanStore((s) => s.rooms[roomId]?.streamingContent ?? "");
  const streamingDiagnosis = useFeynmanStore((s) => s.rooms[roomId]?.streamingDiagnosis ?? null);
  const reflection = useFeynmanStore((s) => s.rooms[roomId]?.reflection ?? null);
  const isStreaming = useFeynmanStore((s) => s.rooms[roomId]?.isStreaming ?? false);
  const loading = useFeynmanStore((s) => s.loading);
  const error = useFeynmanStore((s) => s.error);
  const fetchTopic = useFeynmanStore((s) => s.fetchTopic);
  const sendMessage = useFeynmanStore((s) => s.sendMessage);
  const openRoom = useFeynmanStore((s) => s.openRoom);
  const generateReport = useFeynmanStore((s) => s.generateReport);
  const addProblem = useFeynmanStore((s) => s.addProblem);
  const setProblemStatus = useFeynmanStore((s) => s.setProblemStatus);
  const setQuestionStatus = useFeynmanStore((s) => s.setQuestionStatus);
  const deleteQuestion = useFeynmanStore((s) => s.deleteQuestion);

  const [skills, setSkills] = useState<Skill[]>([]);
  const [teaching, setTeaching] = useState("");
  const [generating, setGenerating] = useState(false);
  const [newProblem, setNewProblem] = useState("");
  const [askOpen, setAskOpen] = useState(false);
  const [plan, setPlan] = useState<LearningPlan | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!id) return;
    if (!user) {
      // 游客：示例房间只读，不发请求
      if (roomId === DEMO_FEYNMAN_ROOM.id) {
        useFeynmanStore.setState((s) => ({
          rooms: {
            ...s.rooms,
            [roomId]: {
              topic: DEMO_FEYNMAN_ROOM,
              streamingContent: "",
              streamingDiagnosis: null,
              reflection: null,
              isStreaming: false,
            },
          },
        }));
      }
      return;
    }
    fetchTopic(Number(id));
  }, [id, user, roomId, fetchTopic]);

  useEffect(() => {
    if (!user) return;
    api.get<Skill[]>("/api/skills").then(setSkills).catch(() => {});
  }, [user]);

  // 建房后 AI 抛 1–2 个开场问题（只生成一次）；失败静默，不挡用户自己开始讲
  const openingTried = useRef<number | null>(null);
  useEffect(() => {
    if (!user || !currentTopic || currentTopic.status === "completed") return;
    if (currentTopic.messages.some((m) => m.action === "opening")) return;
    if (openingTried.current === roomId) return;
    openingTried.current = roomId;
    void openRoom(roomId);
  }, [user, currentTopic, roomId, openRoom]);

  // 学习计时归属：这个房间（标题从 topic 来，路由本身不知道）
  useEffect(() => {
    if (!currentTopic) return;
    const path = `/feynman/${roomId}`;
    setStudyFocus({ path, key: `feynman:${roomId}`, label: currentTopic.name });
    return () => clearStudyFocus(path);
  }, [currentTopic?.id, currentTopic?.name, roomId]);

  // 一个单元一个房间：主题在建房时冻结，进房不再选；上方只展示该主题的第三层子点
  const roomPoints = currentTopic?.knowledge_points ?? [];
  const roomTopics = useMemo(
    () => roomPoints.filter((p) => !p.parent_id),
    [roomPoints],
  );
  const fixedTopic = roomTopics[0] ?? null;
  const activeTopicId = fixedTopic?.id ?? null;
  const childPoints = useMemo(
    () => (fixedTopic ? roomPoints.filter((p) => p.parent_id === fixedTopic.id) : []),
    [roomPoints, fixedTopic],
  );
  // 房间 → 单元问一问的归属键：找包含该主题的学习单元，与单元面板同一个 unit_key
  useEffect(() => {
    if (!user || !currentTopic?.skill_id || currentTopic.skill_id < 0) return;
    api.get<LearningPlan | null>(`/api/skills/${currentTopic.skill_id}/learning-plan`)
      .then(setPlan)
      .catch(() => setPlan(null));
  }, [user, currentTopic?.skill_id]);
  const chatUnitKey = unitKeyForTopic(plan, fixedTopic?.id ?? null);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [currentTopic?.messages, streamingContent]);

  const handleSend = async () => {
    if (!user) return promptLogin();
    if (!teaching.trim() || !id || isStreaming || !activeTopicId) return;
    const text = teaching.trim();
    setTeaching("");
    await sendMessage(Number(id), text, activeTopicId);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleReport = async () => {
    if (!user) return promptLogin();
    if (!id) return;
    setGenerating(true);
    await generateReport(Number(id));
    await fetchTopic(Number(id));
    setGenerating(false);
  };

  const handleAddProblem = async () => {
    if (!user) return promptLogin();
    if (!newProblem.trim()) return;
    const text = newProblem.trim();
    setNewProblem("");
    await addProblem(roomId, text, activeTopicId ?? undefined).catch(() => {});
  };

  const toggleProblem = (p: FeynmanProblem) => {
    if (!user) return promptLogin();
    setProblemStatus(roomId, p.id, p.status === "open" ? "resolved" : "open").catch(() => {});
  };

  // ── Loading / 404 ──
  if (loading && !currentTopic) {
    return (
      <div className="py-12 text-center">
        <LoadingDots />
      </div>
    );
  }
  if (!currentTopic) {
    return (
      <div className="animate-fade-in py-12 text-center">
        <p className="mb-4 text-sm text-muted">房间不存在</p>
        <button
          onClick={() => navigate("/feynman")}
          className="rounded-full bg-blue px-5 py-2 text-sm font-semibold text-white transition-all duration-200 hover:bg-blue/90 active:scale-95"
        >
          返回列表
        </button>
      </div>
    );
  }

  // ── 已完成态 ──
  if (currentTopic.status === "completed") {
    return <CompletedView topicId={currentTopic.id} topicName={currentTopic.name} onBack={goBack} />;
  }

  const rounds = buildRounds(currentTopic.messages || [], currentTopic.evidence || []);
  // 开场示例是 AI 代拟的，不算学习者讲过的轮次
  const userRounds = rounds.filter((r) => r.user && r.user.action !== "opening_hint").length;
  const openProblems = currentTopic.problems.filter((p) => p.status === "open");
  const resolvedProblems = currentTopic.problems.filter((p) => p.status === "resolved");
  const queue = currentTopic.question_queue ?? [];
  const openQuestions = queue.filter((q) => q.status === "open");
  const resolvedQuestions = queue.filter((q) => q.status === "resolved");
  const skillName = currentTopic.skill_id ? skills.find((s) => s.id === currentTopic.skill_id)?.name : null;
  const sourceLabel = currentTopic.skill_id ? `技能库 · ${skillName || "技能"}` : "手动主题";
  const createdDate = new Date(currentTopic.created_at).toLocaleDateString("zh-CN");
  const selectedTitle = fixedTopic?.title ?? null;

  return (
    <div className="page-shell animate-fade-in lg:flex lg:h-full lg:flex-col">
      {/* 顶栏 */}
      <header className="flex shrink-0 items-start justify-between gap-4 border-b border-hairline pb-4">
        <div className="flex min-w-0 items-start gap-2.5">
          <button
            onClick={goBack}
            className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-lg text-muted transition-all duration-200 hover:bg-surface hover:text-ink active:scale-90"
            title={back ? "返回单元讲解" : "返回列表"}
          >
            <ArrowLeft size={16} />
          </button>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="truncate text-lg font-semibold text-ink">{currentTopic.name}</h1>
              <RoomTopicPanel
                topic={fixedTopic}
                kids={childPoints}
                covered={currentTopic.covered_points || []}
                mentioned={currentTopic.mentioned_points || []}
              />
            </div>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted">
              <span>{sourceLabel}</span>
              <span>·</span>
              <span>{userRounds} 轮讲解</span>
              <span>·</span>
              <span>创建于 {createdDate}</span>
            </p>
          </div>
        </div>
        <div className="flex flex-shrink-0 items-center gap-2">
          {currentTopic.skill_id && (
            <button
              onClick={() => (user ? setAskOpen(true) : promptLogin())}
              className="flex items-center gap-1.5 rounded-full border border-hairline bg-canvas px-4 py-1.5 text-xs font-semibold text-charcoal transition-all duration-200 hover:border-blue/40 hover:text-ink active:scale-95"
            >
              问一问
            </button>
          )}
          <button
            onClick={handleReport}
            disabled={generating || isStreaming}
            className="flex flex-shrink-0 items-center gap-1.5 rounded-full bg-blue px-4 py-1.5 text-xs font-semibold text-white transition-all duration-200 hover:bg-blue/90 active:scale-95 disabled:opacity-50"
          >
            <PresentationChart size={14} />
            {generating ? "生成中…" : "生成学习报告"}
          </button>
        </div>
      </header>

      <AppTour tourId="feynman-room" when={rounds.length === 0 && roomPoints.length > 0} />

      <div className="mt-5 grid min-h-0 flex-1 grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_248px]">
        {/* 讲解 + 房间回应 */}
        <div className="flex min-h-0 flex-col">
          <div ref={scrollRef} className="relative min-h-0 flex-1 overflow-y-auto pr-1 lg:pr-4">
            {rounds.length === 0 && !isStreaming ? (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-surface text-slate">
                  <ChatCircleDots size={22} />
                </div>
                <p className="text-sm font-medium text-ink">讲第一遍</p>
                <p className="mt-1 max-w-sm text-xs leading-6 text-muted">
                  这个房间只讲「{fixedTopic?.title ?? "这个主题"}」，直接用自己的话讲就行。房间会在你没讲清、讲错、漏掉的地方接着问。
                </p>
              </div>
            ) : (
              rounds.map((round, i) => {
                const isLast = i === rounds.length - 1;
                const isOpening = !round.user && round.notes.some((n) => n.action === "opening");
                const isSeed = round.user?.action === "opening_hint";
                return (
                  <article
                    key={round.user?.id ?? round.notes[0]?.id ?? i}
                    className="border-b border-hairline py-5 first:pt-0 last:border-b-0"
                  >
                    <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted">
                      {isOpening ? "房间开场" : isSeed ? "开场示例" : `讲解 ${String(round.index).padStart(2, "0")}`}
                    </div>
                    {round.user && (
                      <p className="whitespace-pre-wrap text-sm leading-7 text-ink">{round.user.content}</p>
                    )}
                    {isSeed && (
                      <p className="mt-1 text-[11px] text-muted">
                        AI 代拟的开场示例 —— 你可以顺着它提到的框架，用自己的话继续讲。
                      </p>
                    )}
                    {isLast && reflection && <RoundReflectionBlock reflection={reflection} />}
                    {!isOpening && !isSeed && <RoundDiagnosis items={round.evidence} action={round.notes[0]?.action} />}
                    {round.notes.map((note) => (
                      <RoomNote key={note.id} content={note.content} />
                    ))}
                    {isLast && isStreaming && (
                      <>
                        {streamingDiagnosis && (
                          <RoundDiagnosis
                            items={streamingDiagnosis.dimensions}
                            action={streamingDiagnosis.action}
                            degraded={streamingDiagnosis.degraded}
                          />
                        )}
                        <RoomNote content={streamingContent} streaming />
                      </>
                    )}
                  </article>
                );
              })
            )}
            {rounds.length === 0 && isStreaming && (
              <>
                {reflection && <RoundReflectionBlock reflection={reflection} />}
                {streamingDiagnosis && (
                  <RoundDiagnosis
                    items={streamingDiagnosis.dimensions}
                    action={streamingDiagnosis.action}
                    degraded={streamingDiagnosis.degraded}
                  />
                )}
                <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted">
                  房间开场
                </div>
                <RoomNote content={streamingContent} streaming />
              </>
            )}
          </div>

          {error && !isStreaming && (
            <div className="mt-3 rounded-lg border border-red/20 bg-red/5 px-4 py-3 text-xs text-red">{error}</div>
          )}

          {/* 输入区 */}
          <div className="mt-4 flex-shrink-0 border-t border-hairline pt-4">
            <div
              className="rounded-xl border border-hairline bg-canvas px-4 py-3 transition-all duration-200 focus-within:border-blue/50 focus-within:shadow-[0_0_0_3px_rgba(20,86,240,0.06)]"
              data-tour="feynman-input"
            >
              {selectedTitle && (
                <div className="mb-2 flex items-center gap-1.5 text-[11px] text-muted">
                  <span>本轮</span>
                  <span className="inline-flex items-center gap-1 rounded-full border border-blue/25 bg-blue-light/40 px-2 py-0.5 font-medium text-blue">
                    {selectedTitle}
                  </span>
                  <span>· 换主题点标题旁的选择器</span>
                </div>
              )}
              <textarea
                className="w-full resize-none bg-transparent text-sm leading-6 text-ink outline-none placeholder:text-muted"
                rows={2}
                placeholder={
                  selectedTitle
                    ? `讲讲「${selectedTitle}」…`
                    : "先点标题旁的主题按钮"
                }
                value={teaching}
                onChange={(e) => setTeaching(e.target.value)}
                onKeyDown={handleKeyDown}
                disabled={isStreaming || !activeTopicId}
              />
              <div className="mt-1 flex items-center justify-between gap-3">
                <p className="text-[11px] text-muted">Enter 发送 · Shift+Enter 换行</p>
                <button
                  onClick={handleSend}
                  disabled={!teaching.trim() || isStreaming || !activeTopicId}
                  className="flex flex-shrink-0 items-center gap-1.5 rounded-full bg-blue px-4 py-1.5 text-xs font-semibold text-white transition-all duration-200 hover:bg-blue/90 active:scale-95 disabled:opacity-50 disabled:active:scale-100"
                >
                  {isStreaming ? "回答中…" : "讲解"}
                  <PaperPlaneRight size={13} />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* 右栏：问题跟踪 + 问题队列 */}
        <aside className="relative border-t border-hairline pt-5 lg:min-h-0 lg:overflow-y-auto lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
          <div>
            <div className="flex items-baseline justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">待解决</h2>
              <span className="text-xs text-muted">{openProblems.length}</span>
            </div>

          {openProblems.length === 0 ? (
            <p className="mt-3 text-xs leading-6 text-muted">还没有记下的卡点。想到什么，随手记在这里。</p>
          ) : (
            <div className="mt-3 space-y-2">
              {openProblems.map((p) => (
                <div
                  key={p.id}
                  className="group flex items-start gap-2 rounded-lg border border-hairline bg-canvas px-3 py-2.5"
                >
                  <button
                    onClick={() => toggleProblem(p)}
                    className="mt-0.5 flex h-4 w-4 flex-shrink-0 items-center justify-center rounded-full border border-hairline text-slate transition-colors hover:border-green hover:text-green"
                    title="标记已解决"
                  >
                    <Check size={10} />
                  </button>
                  <div className="min-w-0 flex-1">
                    {p.source !== "manual" && (
                      <span className="mb-1 inline-flex rounded-full bg-amber/10 px-1.5 py-0.5 text-[10px] font-medium text-amber">
                        自动
                      </span>
                    )}
                    <p className="text-xs leading-5 text-ink">{p.content}</p>
                  </div>
                  {p.node_id && currentTopic.skill_id && (
                    <button
                      onClick={() => navigate(
                        `/skills/${currentTopic.skill_id}?focus=${encodeURIComponent(p.node_id!)}`
                        + `&weak=${encodeURIComponent(p.content)}`
                        + `&dim=${encodeURIComponent(p.dimension || "")}`
                        + `&room=${roomId}`
                      )}
                      className="flex-shrink-0 text-[10px] font-medium text-blue hover:underline"
                      title="去技能库看这个知识点的单元讲解"
                    >
                      去学
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="mt-3 flex items-center gap-1.5">
            <input
              value={newProblem}
              onChange={(e) => setNewProblem(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleAddProblem();
                }
              }}
              placeholder="记一个卡点…"
              className="min-w-0 flex-1 rounded-lg border border-hairline bg-canvas px-2.5 py-1.5 text-xs text-ink outline-none transition-all placeholder:text-muted focus:border-blue/50"
            />
            <button
              onClick={handleAddProblem}
              disabled={!newProblem.trim()}
              className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full bg-blue text-white transition-all duration-200 hover:bg-blue/90 active:scale-90 disabled:opacity-40"
              title="添加"
            >
              <Plus size={13} />
            </button>
          </div>
          <p className="mt-2 text-[11px] leading-5 text-muted">准确性不达标会自动记在这里；想到的卡点也可以手动添加。</p>

          {resolvedProblems.length > 0 && (
            <details className="mt-4">
              <summary className="cursor-pointer text-[11px] text-muted hover:text-ink">
                已解决 {resolvedProblems.length}
              </summary>
              <div className="mt-2 space-y-1.5">
                {resolvedProblems.map((p) => (
                  <div key={p.id} className="flex items-start gap-2 rounded-lg bg-surface px-2.5 py-2">
                    <p className="min-w-0 flex-1 text-[11px] leading-5 text-muted line-through">{p.content}</p>
                    <button
                      onClick={() => toggleProblem(p)}
                      className="flex-shrink-0 text-[10px] text-slate hover:text-blue"
                    >
                      重开
                    </button>
                  </div>
                ))}
              </div>
            </details>
          )}
          </div>

          <div className="mt-6 border-t border-hairline pt-4">
            <div className="flex items-baseline justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-muted">问题队列</h2>
              <span className="text-xs text-muted">{openQuestions.length}</span>
            </div>
            <p className="mt-2 text-[11px] leading-5 text-muted">
              AI 的候选追问都收在这里；先忽略也不丢，想答再恢复。
            </p>

            {openQuestions.length === 0 ? (
              <p className="mt-3 text-xs leading-6 text-muted">暂无待回答的候选问题。</p>
            ) : (
              <div className="mt-3 space-y-2">
                {openQuestions.map((q) => (
                  <div key={q.id} className="rounded-lg border border-hairline bg-canvas px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded-full bg-surface px-1.5 py-0.5 text-[10px] text-slate">
                        {DIMENSION_LABEL[q.dimension] || "追问"}
                      </span>
                      <span className="text-[10px] text-muted">#{q.id}</span>
                    </div>
                    <p className="mt-1.5 text-xs leading-5 text-ink">{q.question}</p>
                    <div className="mt-1.5 flex justify-end gap-3">
                      <button
                        onClick={() => (user ? void deleteQuestion(roomId, q.id) : promptLogin())}
                        className="text-[10px] text-muted transition-colors hover:text-amber"
                      >
                        忽略
                      </button>
                      <button
                        onClick={() => (user ? void setQuestionStatus(roomId, q.id, "resolved") : promptLogin())}
                        className="text-[10px] font-medium text-green hover:underline"
                      >
                        已解决
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {resolvedQuestions.length > 0 && (
              <details className="mt-3">
                <summary className="cursor-pointer text-[11px] text-muted hover:text-ink">
                  已解决 {resolvedQuestions.length}
                </summary>
                <div className="mt-2 space-y-1.5">
                  {resolvedQuestions.map((q) => (
                    <div key={q.id} className="flex items-start gap-2 rounded-lg bg-surface px-2.5 py-2">
                      <p className="min-w-0 flex-1 text-[11px] leading-5 text-muted line-through">{q.question}</p>
                      <button
                        onClick={() => (user ? void setQuestionStatus(roomId, q.id, "open") : promptLogin())}
                        className="flex-shrink-0 text-[10px] text-slate hover:text-blue"
                      >
                        重开
                      </button>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </div>
        </aside>
      </div>
      {currentTopic.skill_id && (
        <UnitAskDrawer
          open={askOpen}
          onClose={() => setAskOpen(false)}
          skillId={currentTopic.skill_id}
          unitKey={chatUnitKey}
          suggestions={childPoints.slice(0, 3).map((c) => `${c.title}是什么？`)}
        />
      )}
      {loginDialog}
    </div>
  );
}

// ─── 标题旁的主题面板：主题固定，只展示第三层子点的覆盖状态 ─────────
function RoomTopicPanel({
  topic, kids, covered, mentioned,
}: {
  topic: FeynmanPoint | null;
  kids: FeynmanPoint[];
  covered: string[];
  mentioned: string[];
}) {
  const [open, setOpen] = useState(false);
  const coveredSet = new Set(covered);
  const mentionedSet = new Set(mentioned);
  const coveredCount = kids.filter((c) => coveredSet.has(c.id)).length;

  return (
    <div className="relative z-50">
      <button
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-blue/30 bg-blue-light px-2.5 py-1 text-[11.5px] text-blue transition-colors active:scale-95"
        title="查看这个主题的第三层知识点"
      >
        <TreeStructure size={12} />
        <b className="font-semibold">{topic ? `${topic.id} ${topic.title}` : "主题未加载"}</b>
        <span className="text-[9.5px] text-muted">{coveredCount}/{kids.length}</span>
        <CaretDown size={10} className="text-muted" />
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute left-0 top-[calc(100%+8px)] z-50 w-[520px] max-w-[calc(100vw-80px)] rounded-xl border border-hairline bg-canvas p-3 shadow-[0_16px_38px_rgba(0,0,0,0.13)]">
            <div className="mb-2 flex items-baseline justify-between gap-3">
              <span className="text-xs font-semibold text-ink">第三层知识点</span>
              <span className="text-[10.5px] text-muted">主题已固定，本房间只讲它</span>
            </div>
            {kids.length === 0 ? (
              <p className="text-[11px] text-muted">这个主题没有第三层子点，直接按主题整体讲。</p>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5">
                {kids.map((c) => {
                  const state = coveredSet.has(c.id) ? "covered" : mentionedSet.has(c.id) ? "mentioned" : "none";
                  return (
                    <span
                      key={c.id}
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] ${
                        state === "covered"
                          ? "border-transparent bg-green/10 text-green"
                          : state === "mentioned"
                            ? "border-amber/40 bg-canvas text-amber"
                            : "border-dashed border-hairline bg-canvas text-muted"
                      }`}
                    >
                      <span className={`h-1.5 w-1.5 rounded-full ${
                        state === "covered"
                          ? "bg-green"
                          : state === "mentioned"
                            ? "border border-amber"
                            : "border border-dashed border-hairline"
                      }`} />
                      {c.title}
                    </span>
                  );
                })}
              </div>
            )}
            <p className="mt-2 text-[9.5px] text-muted">绿=已覆盖 · 黄=提及未讲清 · 虚线=未涉及</p>
          </div>
        </>
      )}
    </div>
  );
}

// ─── 本轮五维诊断（证据 = 用户原话）────────────────────
type DiagnosisItem = Pick<RubricEvidence, "dimension" | "score" | "evidence" | "missing"> & {
  id?: number;
};

const DIMENSION_LABEL: Record<string, string> = Object.fromEntries(
  RUBRIC_DIMENSIONS.map((d) => [d.key, d.label]),
);

function RoundDiagnosis({
  items, action, degraded = false,
}: {
  items: DiagnosisItem[];
  action?: string;
  degraded?: boolean;
}) {
  if (!items.length && !degraded && action !== "off_topic") return null;
  const actionLabel = action ? ACTION_LABELS[action as FeynmanAction] : null;

  return (
    <div className="mt-3 rounded-lg border border-hairline bg-surface px-3.5 py-3">
      <div className="mb-2 flex flex-wrap items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted">
        <span>本轮诊断</span>
        {actionLabel && (
          <span className="rounded-full border border-hairline bg-canvas px-2 py-0.5 font-normal normal-case tracking-normal text-slate">
            {actionLabel}
          </span>
        )}
        {degraded && (
          <span className="font-normal normal-case tracking-normal text-amber">诊断没跑成</span>
        )}
      </div>
      {items.length === 0 ? (
        <p className="text-[11px] leading-5 text-muted">
          {action === "off_topic"
            ? "这轮讲的是另一个主题，没有计入当前主题的五维。"
            : "这一轮没有评出新证据，房间会请你补充一个具体例子。"}
        </p>
      ) : (
        <div className="space-y-2.5">
          {items.map((it, i) => {
            const evidence = it.evidence[0];
            return (
              <div key={it.id ?? `${it.dimension}-${i}`}>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-ink">
                    {DIMENSION_LABEL[it.dimension] ?? it.dimension}
                  </span>
                </div>
                {evidence && (
                  <p className="mt-1 border-l-2 border-hairline pl-2 text-[11px] leading-5 text-slate">
                    「{evidence}」
                  </p>
                )}
                {it.missing.length > 0 && (
                  <p className="mt-1 text-[11px] leading-5 text-amber">缺口：{it.missing.join("；")}</p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ─── 旁听反馈：强表扬 + 弱化复述 ─────────────────────────
function RoundReflectionBlock({
  reflection,
}: {
  reflection: { praise: string; listen: string };
}) {
  return (
    <div className="mt-3">
      {reflection.praise && (
        <div className="praise-pop flex items-start gap-2 rounded-xl border border-green/25 bg-green/5 px-3.5 py-2.5">
          <Sparkle size={15} weight="fill" className="mt-1 shrink-0 text-green" />
          <p className="text-[13px] leading-6 text-charcoal">{reflection.praise}</p>
        </div>
      )}
      {reflection.listen && (
        <p className="mt-2 border-l-2 border-[#e8e8e5] pl-3 text-[11.5px] italic leading-6 text-muted">
          {reflection.listen}
        </p>
      )}
    </div>
  );
}

// ─── 一条房间回应 ─────────────────────────
function RoomNote({ content, streaming = false }: { content: string; streaming?: boolean }) {
  return (
    <div className="mt-4 border-l-2 border-blue/45 pl-4">
      {/* 回应类型标签位：具体分类待定（线索 / 追问 / 反馈只是设计示意），定了以后在这里渲染 */}
      <div className="mb-1 flex items-center gap-1.5">
        <Sparkle size={12} weight="fill" className="text-blue" />
        <span className="sr-only">房间回应</span>
      </div>
      {content ? (
        <MarkdownContent content={content} />
      ) : streaming ? (
        <LoadingDots label="房间在想…" />
      ) : null}
      {streaming && content && (
        <span className="ml-0.5 inline-block h-4 w-1.5 animate-pulse rounded-sm bg-slate align-middle" />
      )}
    </div>
  );
}

// ─── 已完成态 ─────────────────────────────
function CompletedView({ topicId, topicName, onBack }: { topicId: number; topicName: string; onBack: () => void }) {
  const [downloading, setDownloading] = useState(false);

  const handleDownload = async () => {
    setDownloading(true);
    await useFeynmanStore.getState().generateReport(topicId); // POST + blob 下载
    setDownloading(false);
  };

  return (
    <div className="page-shell animate-fade-in py-14 text-center">
      <div className="mx-auto mb-6 max-w-lg rounded-xl border border-hairline bg-canvas p-10">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-blue-light text-blue">
          <CheckCircle size={30} weight="fill" />
        </div>
        <h2 className="mb-2 text-xl font-bold text-ink">「{topicName}」讲完了</h2>
        <p className="mb-6 text-sm text-slate">这间房的学习报告已生成，可以下载回顾。</p>
        <div className="flex items-center justify-center gap-3">
          <button
            onClick={onBack}
            className="rounded-full border border-hairline bg-transparent px-5 py-2 text-sm font-medium text-ink transition-all duration-200 hover:bg-surface active:scale-95"
          >
            返回列表
          </button>
          <button
            onClick={handleDownload}
            disabled={downloading}
            className="flex items-center gap-1.5 rounded-full bg-blue px-5 py-2 text-sm font-semibold text-white transition-all duration-200 hover:bg-blue/90 active:scale-95 disabled:opacity-60"
          >
            <Download size={15} />
            {downloading ? "生成中…" : "下载 PPT 报告"}
          </button>
        </div>
      </div>
    </div>
  );
}
