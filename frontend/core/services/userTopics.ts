/**
 * 用户自加主题（不在图谱里的知识点）的本地存储。
 *
 * 归属 = 用户 + 技能 + 单元（unitKey 与笔记/进度同一个锚）。读写只在这里，
 * 避免工作台和面板各拼一份 key。
 */
const PREFIX = "user_topics__";

export const USER_TOPICS_MAX = 10;

export function userTopicsKeyOf(userId: number | undefined, skillId: number, unitKey: string): string {
  return `${PREFIX}u${userId ?? "anon"}__${skillId}__${unitKey}`;
}

export function loadUserTopics(key: string): string[] {
  try {
    const raw = localStorage.getItem(key);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? list.filter((t): t is string => typeof t === "string") : [];
  } catch {
    return [];
  }
}

export function saveUserTopics(key: string, list: string[]): void {
  try { localStorage.setItem(key, JSON.stringify(list)); } catch { /* ignore */ }
}

/** 某个技能下所有自加主题，按 unitKey 分组（工作台「扩展内容」用） */
export function listUserTopicsForSkill(
  userId: number | undefined,
  skillId: number
): { unitKey: string; titles: string[] }[] {
  const prefix = `${PREFIX}u${userId ?? "anon"}__${skillId}__`;
  const out: { unitKey: string; titles: string[] }[] = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(prefix)) continue;
      const titles = loadUserTopics(key);
      if (titles.length) out.push({ unitKey: key.slice(prefix.length), titles });
    }
  } catch {
    return [];
  }
  return out;
}
