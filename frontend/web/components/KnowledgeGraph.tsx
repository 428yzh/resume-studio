import { useMemo } from "react";
import {
  branchProgress, leafStateOf, scoreLabel, skillTotal, tierOf, treeProgress,
  type GraphNode, type LeafState, type NodeScore,
} from "@core/models/skill";
import { TIER_CLS, TIER_COLOR } from "./tierStyles";

/* 知识图谱 ·「职树」左干右枝（2026-11-12 替换放射状网状图）
   左侧一根主干（绿色水位 = 已掌握比例），右侧每行一根枝条托起一组叶片胶囊。
   第三层子点 = 叶片，四态：● 费曼已验证 / ◎ 自评能讲清 / ◐ 听过 / ◌ 没接触。
   点叶片直接切自评（0→1→2→0），不再需要单独的「自评」弹窗。
   图例见 design/2026-11-12 知识图谱 职树主题设计稿.html 方案 A。 */

/** 叶片四态的配色。改色只改这里，胶囊与图例共用 */
const LEAF_STYLE: Record<LeafState, { cls: string; dot: string; label: string }> = {
  verified: {
    cls: "bg-[#e6f4f1] border-[#9ed1c7] text-[#0a5248] font-medium",
    dot: "bg-green",
    label: "费曼已验证",
  },
  self: {
    cls: "bg-[#eefaf3] border-[#8ce0b5] text-[#166534]",
    dot: "bg-white border-2 border-[#22a06b]",
    label: "自评能讲清（待验证）",
  },
  heard: {
    cls: "bg-[#fef7ec] border-[#f7cb8b] text-[#92400e]",
    dot: "bg-white border-2 border-amber",
    label: "听过 / 待补",
  },
  none: {
    cls: "bg-canvas border-dashed border-[#d4d4d4] text-muted",
    dot: "bg-white border border-dashed border-[#c4c4c4]",
    label: "没接触",
  },
};

export { leafStateOf };

/** 整棵树的进度（已掌握含自评）。**与后端 `_graph_summary` 同口径** */
export const coverageOf = treeProgress;

/** 第四层及更深：只在结构上展示，不计分也不做覆盖标记 */
export function deepGroups(nodes: GraphNode[]): { parent: GraphNode; nodes: GraphNode[] }[] {
  return nodes.flatMap((n) =>
    (n.children ?? [])
      .filter((k) => (k.children?.length ?? 0) > 0)
      .map((k) => ({ parent: k, nodes: k.children! })),
  );
}

const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n) + "…" : s);

export default function KnowledgeGraph({
  nodes, scores = {}, selfAssessment = {}, mentioned, selected, onSelect, selectable,
  onRate, onGoFeynman,
}: {
  nodes: GraphNode[];
  scores?: Record<string, NodeScore>;
  /** 第三层熟悉度自评：0 没接触 / 1 听过 / 2 能讲清 */
  selfAssessment?: Record<string, number>;
  /** 第三层「只提到、没讲清」的节点 id（费曼房间传） */
  mentioned?: Set<string>;
  selected?: string | null;
  onSelect?: (nodeId: string) => void;
  selectable?: (nodeId: string) => boolean;
  /** 点叶片切换自评（0→1→2→0）。不传 = 只读预览 */
  onRate?: (nodeId: string, nextLevel: 0 | 1 | 2) => void;
  /** 点枝条右侧「去费曼 →」 */
  onGoFeynman?: (topicNodeId: string) => void;
}) {
  const progress = useMemo(
    () => treeProgress(nodes, scores, selfAssessment, mentioned),
    [nodes, scores, selfAssessment, mentioned],
  );
  const total = useMemo(() => skillTotal(nodes, scores), [nodes, scores]);
  // 总分的来源：只有费曼五维齐才叫「掌握度」，纯答题只叫「正确率」，混了叫「参考分」
  const sourceKind = useMemo(() => {
    const kinds = new Set(
      nodes
        .map((n) => (scores[n.id]?.score != null ? scores[n.id]?.source : null))
        .filter((s): s is NonNullable<NodeScore["source"]> => !!s),
    );
    return kinds.size === 1 ? [...kinds][0] : kinds.size > 1 ? "mixed" : null;
  }, [nodes, scores]);

  return (
    <div className="w-full" data-testid="knowledge-graph">
      {/* ── 树体 ── */}
      <div className="relative flex flex-col gap-3.5 pl-9">
        {/* 主干：灰槽 + 从下往上漫的绿色水位（= 已掌握比例） */}
        <div className="absolute bottom-2 left-3 top-2 w-1 overflow-hidden rounded bg-[#ececec]">
          <div
            className="absolute inset-x-0 bottom-0 rounded bg-gradient-to-t from-green to-[#57c49a] transition-[height] duration-300"
            style={{ height: `${progress.pct}%` }}
            data-testid="tree-trunk-fill"
          />
        </div>

        {nodes.map((topic, idx) => {
          const branch = branchProgress(topic, scores, selfAssessment, mentioned);
          const active = branch.mastered > 0;
          const score = scores[topic.id];
          const tier = tierOf(score?.score);
          const kids = topic.children ?? [];
          return (
            <section
              key={topic.id}
              className="relative flex flex-wrap items-start gap-x-4 gap-y-2 rounded-xl border border-hairline bg-[#fcfcfc] px-3.5 py-3"
              style={score?.score != null ? { borderLeftColor: TIER_COLOR[tier], borderLeftWidth: 3 } : undefined}
            >
              {/*  curved 枝：从主干连到这一行 */}
              <span
                aria-hidden
                className={`absolute -left-[22px] top-4 h-3 w-[22px] rounded-bl-[10px] border-b-2 border-l-2 ${
                  active ? "border-[#8bd4b5]" : "border-[#dcdcdc]"
                }`}
              />
              {/* 主干上的节（芽点） */}
              <span
                aria-hidden
                className={`absolute -left-[25px] top-3.5 h-2.5 w-2.5 rounded-full border-2 border-white ${
                  active ? "bg-green ring-1 ring-green" : "bg-white ring-1 ring-[#cfcfcf]"
                }`}
              />

              <div className="w-[190px] shrink-0">
                <button
                  type="button"
                  onClick={onSelect ? () => onSelect(topic.id) : undefined}
                  className={`flex items-center gap-1.5 text-left text-[13.5px] font-semibold ${
                    active ? "text-ink" : "text-slate"
                  } ${onSelect ? "hover:underline" : ""}`}
                  title={onSelect ? "查看这一块的来源" : undefined}
                >
                  <span className="truncate">{idx + 1}. {topic.title}</span>
                </button>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-slate">
                  <span className="tabular-nums">
                    {branch.total === 0
                      ? "还没有进度"
                      : branch.mastered === branch.total
                        ? `已掌握 ${branch.total}/${branch.total}`
                        : `已掌握 ${branch.mastered}/${branch.total}`}
                  </span>
                  {score?.score != null && (
                    <span className={`rounded border px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${TIER_CLS[tier].chip} ${TIER_CLS[tier].pill}`}>
                      {scoreLabel(score.source)} {score.score}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                {kids.length === 0 ? (
                  <span className="text-[12px] text-muted">这一块没有子点，直接按整体证据算</span>
                ) : (
                  kids.map((kid) => {
                    const state = leafStateOf(kid.id, scores, selfAssessment, mentioned);
                    const style = LEAF_STYLE[state];
                    const clickable = !!onRate && state !== "verified";
                    const rateable = !!onRate && (!selectable || selectable(kid.id));
                    return (
                      <button
                        key={kid.id}
                        type="button"
                        disabled={!clickable || !rateable}
                        onClick={
                          clickable && rateable
                            ? () => {
                                const cur = selfAssessment[kid.id];
                                const curLevel = cur === 2 ? 2 : cur === 1 ? 1 : 0;
                                onRate!(kid.id, (((curLevel + 1) % 3) as 0 | 1 | 2));
                              }
                            : undefined
                        }
                        title={
                          state === "verified"
                            ? `${kid.title} · ${style.label}（费曼讲清了，不再降级）`
                            : `${kid.title} · ${style.label}${clickable ? " · 点击切换" : ""}`
                        }
                        aria-label={`${kid.title} · ${style.label}`}
                        className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12.5px] transition-transform ${style.cls} ${
                          clickable && rateable ? "cursor-pointer hover:-translate-y-px" : "cursor-default"
                        }`}
                      >
                        <span className={`h-2 w-2 shrink-0 rounded-full ${style.dot}`} />
                        <span className="max-w-[190px] truncate">{kid.title}</span>
                      </button>
                    );
                  })
                )}
              </div>

              {onGoFeynman && (
                <button
                  type="button"
                  onClick={() => onGoFeynman(topic.id)}
                  className="self-center whitespace-nowrap text-[11.5px] font-medium text-blue hover:underline"
                >
                  去费曼 →
                </button>
              )}

              {/* 第四层：只展示结构 */}
              {(topic.children ?? []).some((k) => (k.children?.length ?? 0) > 0) && (
                <div
                  className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 pl-1 text-[11px] text-slate"
                  data-testid="deep-nodes"
                >
                  <span className="text-muted">更深一层</span>
                  {deepGroups([topic]).map(({ parent, nodes: deepKids }) => (
                    <span key={parent.id} className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="text-muted">{cut(parent.title, 10)}：</span>
                      {deepKids.map((n) => (
                        <span key={n.id} className="inline-flex items-center gap-1.5">
                          <span className="h-2 w-2 shrink-0 rounded-full border border-dashed border-[#cfcec9] bg-canvas" />
                          <span className="text-muted">{cut(n.title, 14)}</span>
                        </span>
                      ))}
                    </span>
                  ))}
                </div>
              )}
            </section>
          );
        })}

        {/* 树根：整棵树的进度。分母是「已自评」，没自评就明说，别显示 0/0 */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 self-start rounded-full bg-[#14351f] px-4 py-1.5 text-[12px] font-semibold text-white">
          {progress.total === 0 ? (
            <span>🌱 还没有进度 —— 点下面任意叶片选「听过 / 能讲清」</span>
          ) : (
            <>
              <span>🌱 已掌握 {progress.mastered} / {progress.total}（{progress.pct}%）</span>
              <span className="font-normal text-white/70">
                费曼已验证 {progress.verified} / {progress.total}
              </span>
            </>
          )}
          {total != null && (
            <span className="font-normal text-white/70">· {scoreLabel(sourceKind)} {total}</span>
          )}
        </div>
      </div>

      {/* ── 图例 ── */}
      <div className="mt-3 flex flex-wrap items-center gap-x-3.5 gap-y-1.5 border-t border-dashed border-hairline pt-3 text-[11px] text-slate">
        {(["verified", "self", "heard", "none"] as LeafState[]).map((s) => (
          <span key={s} className="inline-flex items-center gap-1.5">
            <span className={`h-2.5 w-2.5 rounded-full ${LEAF_STYLE[s].dot}`} />
            {s === "verified" ? "费曼已验证" : s === "self" ? "自评能讲清" : s === "heard" ? "听过 / 待补" : "没接触"}
          </span>
        ))}
        {onRate && (
          <span className="ml-auto text-muted">直接点叶片切换自评：没接触 → 听过 → 能讲清</span>
        )}
      </div>

      {/* 分数档图例：颜色只给「有分的主题」左侧一竖条 + 分数徽标；文字仍写来源与分数，不只靠颜色 */}
      <div className="mt-2 flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-[11px] text-slate">
        <span className="text-muted">分数档</span>
        {([
          [0, "未测"],
          [1, "缺口 <25"],
          [2, "有缝 25–49"],
          [3, "基本可用 50–74"],
          [4, "熟练 75+"],
        ] as const).map(([tier, label]) => (
          <span key={tier} className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: TIER_COLOR[tier] }} />
            {label}
          </span>
        ))}
        <span className="text-muted">（未测不画竖条）</span>
      </div>
    </div>
  );
}
