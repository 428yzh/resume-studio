/** 学习会话计时：bucket 归属 + 每段时长计算（纯函数，单测钉住边界） */

/** 每 30 秒把这一段落一次盘，页面崩了最多丢 30 秒 */
export const STUDY_TICK_SECONDS = 30;
/** 最近 5 分钟内有过交互（含鼠标移动）才算还在学 */
export const STUDY_IDLE_MS = 5 * 60_000;
/** 服务端同样截断到 120 秒 */
export const STUDY_MAX_SECONDS = 120;

export interface StudyContext {
  /** bucket key，服务端唯一键的一部分 */
  key: string;
  label: string;
}

/** 路由 → 学习板块。标签先用默认值，页面知道具体标题时再用 studyFocus 覆盖 */
export function scopeForRoute(pathname: string): StudyContext | null {
  if (/^\/resumes(\/|$)/.test(pathname)) {
    const id = pathname.match(/^\/resumes\/(\d+)/)?.[1];
    return id
      ? { key: `resume:${id}`, label: "简历" }
      : { key: "resume", label: "简历列表" };
  }
  if (/^\/jd(\/|$)/.test(pathname)) return { key: "jd", label: "JD 分析" };
  const skill = pathname.match(/^\/skills\/(\d+)/);
  if (skill) return { key: `skill:${skill[1]}`, label: "技能" };
  if (/^\/skills(\/|$)/.test(pathname)) return { key: "skills", label: "技能库" };
  if (/^\/quiz(\/|$)/.test(pathname)) return { key: "quiz", label: "面试题库" };
  const room = pathname.match(/^\/feynman\/(\d+)/);
  if (room) return { key: `feynman:${room[1]}`, label: "费曼房间" };
  if (/^\/feynman(\/|$)/.test(pathname)) return { key: "feynman", label: "费曼学习" };
  return null; // /study /admin 等不算学习时间
}

/** 返回这一段应上报的秒数；null = 不计（后台 / 久未交互 / 不足 5 秒） */
export function segmentSeconds(opts: {
  now: number;
  start: number;
  lastActivity: number;
  visible: boolean;
}): number | null {
  const { now, start, lastActivity, visible } = opts;
  if (!visible) return null;
  if (now - lastActivity > STUDY_IDLE_MS) return null;
  const seconds = Math.floor((now - start) / 1000);
  if (seconds < 5) return null;
  return Math.min(seconds, STUDY_MAX_SECONDS);
}
