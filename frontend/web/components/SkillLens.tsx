import { tierOf, type GraphNode, type NodeScore } from "@core/models/skill";
import { TIER_COLOR } from "@web/components/tierStyles";

/* 技能行右边那颗 30px 玻璃珠里的缩图（设计稿 `2026-10-27 技能库重设计 v2.html`）。
   只有顶层节点 + 中心点：30px 里再画子树就是一坨墨点。点开看全图 = 弹层预览知识图谱。 */
const ANGLES: Record<number, number[]> = {
  1: [-90], 2: [-90, 90], 3: [-90, 30, 150], 4: [-90, 0, 90, 180], 5: [-90, -18, 54, 126, 198],
};

/** 顶层节点 4-6 个是常态；表里没有的个数均分一圈 */
function anglesFor(n: number): number[] {
  return ANGLES[n] ?? Array.from({ length: n }, (_, i) => -90 + (360 / n) * i);
}

/** 和 TIER_CLS 同一套档位与颜色（都取自 tierStyles，改档先改 tierOf） */

export default function SkillLens({ nodes, scores }: { nodes: GraphNode[]; scores?: Record<string, NodeScore> | null }) {
  const cx = 11, cy = 11, R = 7;
  const angles = anglesFor(nodes.length);
  const pts = nodes.map((nd, i) => {
    const a = (angles[i] * Math.PI) / 180;
    const score = scores?.[nd.id]?.score;
    return {
      x: +(cx + R * Math.cos(a)).toFixed(1),
      y: +(cy + R * Math.sin(a)).toFixed(1),
      fill: score == null ? null : TIER_COLOR[tierOf(score)],
    };
  });
  return (
    <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true" className="relative z-[1] block">
      {pts.map((p, i) => (
        <line key={`e${i}`} x1={cx} y1={cy} x2={p.x} y2={p.y} stroke="#e2e1dd" strokeWidth={0.6} />
      ))}
      <circle cx={cx} cy={cy} r={1.9} fill="#5f5e58" />
      {pts.map((p, i) =>
        p.fill
          ? <circle key={i} cx={p.x} cy={p.y} r={1.6} fill={p.fill} />
          : <circle key={i} cx={p.x} cy={p.y} r={1.6} fill="#fff" stroke="#cfcec9" strokeWidth={0.7} />,
      )}
    </svg>
  );
}
