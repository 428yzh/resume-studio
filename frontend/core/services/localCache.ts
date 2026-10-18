import { api } from "@core/api/client";

/**
 * AI 结果缓存（讲解 / 线索提示 / 关键词 / JD 面试题）。
 *
 * 真源在服务端 `ai_cache` 表（按用户隔离）：换设备、清浏览器都还在。
 * 不再是 localStorage —— 老键里的缓存直接作废（AI 产物，重生成一次即可）。
 * 写失败静默：缓存丢了大不了下次重调一次 AI。
 */
export async function cacheGet(key: string): Promise<string | null> {
  try {
    const data = await api.get<{ value: string | null }>(
      `/api/ai/cache?key=${encodeURIComponent(key)}`
    );
    return data.value;
  } catch {
    return null;
  }
}

export async function cacheSet(key: string, value: string): Promise<void> {
  try {
    await api.put(`/api/ai/cache`, { key, value });
  } catch { /* 缓存写失败不打断主流程 */ }
}

export async function cacheDel(key: string): Promise<void> {
  try {
    await api.del(`/api/ai/cache?key=${encodeURIComponent(key)}`);
  } catch { /* ignore */ }
}

/** 读结构化缓存：解析不了（旧格式/手改过）当没缓存 */
export async function cacheGetJSON<T>(key: string): Promise<T | null> {
  const raw = await cacheGet(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

/* ── 缓存键。LearningPanel 与 SkillLibrary 共用，改一处即可 ── */
export function explainCacheKey(skillId: number, step: number) {
  return `explain__${skillId}__step${step}`;
}
export function topicCacheKey(skillId: number, step: number, topic: string) {
  return `topic__${skillId}__step${step}__${topic}`;
}
export function promptsCacheKey(skillId: number, step: number) {
  return `cornell_prompts__${skillId}__step${step}`;
}
export function topicsCacheKey(skillId: number, step: number) {
  return `explain_topics__${skillId}__step${step}`;
}

/** JD 技能面试题缓存键：同一技术 + 掌握程度只调一次 AI（JD 详情与匹配分析两个入口共用） */
export function questionsCacheKey(tech: string, level: string) {
  return `jd_questions__${tech}__${level}`;
}

/** 题目是否真拿到了。空的 `{questions: []}` 是「HTTP 200 但解析没出题」的产物 ——
 *  当成已加载会永久命中缓存分支，用户再点也不会重调 AI（2026-10-15 实测）。 */
export function hasQuestions(value: { questions?: unknown } | null | undefined): boolean {
  return Array.isArray(value?.questions) && value.questions.length > 0;
}
