import type { FeynmanMessage, RubricEvidence } from "@core/models/feynman";

export interface FeynmanRound {
  index: number;
  user: FeynmanMessage | null;
  notes: FeynmanMessage[];
  /** 本轮诊断（按 message_id 挂到用户讲解上）；旧房间没有 */
  evidence: RubricEvidence[];
}

/** 线性消息 → 「一轮讲解 + 房间回应」；AI 先开口时也单独占一轮。
 *  evidence 按 message_id 归属，服务端把每轮的五维证据写在用户消息 id 上。 */
export function buildRounds(
  messages: FeynmanMessage[],
  evidence: RubricEvidence[] = [],
): FeynmanRound[] {
  const rounds: FeynmanRound[] = [];
  for (const m of messages) {
    if (m.role === "user" || rounds.length === 0) {
      const isUser = m.role === "user";
      rounds.push({
        index: rounds.length + 1,
        user: isUser ? m : null,
        notes: isUser ? [] : [m],
        evidence: [],
      });
    } else {
      rounds[rounds.length - 1].notes.push(m);
    }
  }
  const byRound = new Map<number, RubricEvidence[]>();
  for (const ev of evidence) {
    if (ev.message_id == null) continue;
    const bucket = byRound.get(ev.message_id) ?? [];
    bucket.push(ev);
    byRound.set(ev.message_id, bucket);
  }
  for (const round of rounds) {
    if (round.user) round.evidence = byRound.get(round.user.id) ?? [];
  }
  return rounds;
}

type PlanLike = { steps: { node_ids?: string[] }[] } | null;

/** 房间主题 → 所属单元的 unit_key：与单元学习面板的问一问共用同一个会话键 */
export function unitKeyForTopic(plan: PlanLike, topicId: string | null): string {
  if (!topicId) return "";
  const step = plan?.steps.find((s) => s.node_ids?.includes(topicId));
  return step?.node_ids?.join(",") || topicId;
}

const MINUTE = 60_000;const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** 房间列表行的时间：一周内给相对时间，更早给日期。 */
export function timeAgo(iso: string, now = Date.now()): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const diff = now - t;
  if (diff < MINUTE) return "刚刚";
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)} 分钟前`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)} 小时前`;
  if (diff < 2 * DAY) return "昨天";
  if (diff < 7 * DAY) return `${Math.floor(diff / DAY)} 天前`;
  return new Date(t).toLocaleDateString("zh-CN");
}
