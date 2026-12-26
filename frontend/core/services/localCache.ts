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
  // v3：讲解档位契约 + 概述/深入分工 + 自动深一档（2026-12-06）；换键让旧稿失效
  return `explain_v3__${skillId}__step${step}`;
}
export function topicCacheKey(skillId: number, step: number, topic: string) {
  // v3：同上，深入讲解也要吃新契约
  return `topic_v3__${skillId}__step${step}__${topic}`;
}
export function promptsCacheKey(skillId: number, step: number) {
  // v4：线索从 5 题改成 3-4 题（2026-10-30，5 题太多没有作答欲望）；旧稿作废
  return `cornell_prompts_v4__${skillId}__step${step}`;
}
export function topicsCacheKey(skillId: number, step: number) {
  // v2：关键词要求具体概念 + 纯文本（2026-12-06）；旧关键词不再作为深入讲解入口
  return `explain_topics_v2__${skillId}__step${step}`;
}

/** 学习资源块单独缓存（2026-10-28 从讲解里拆出，与讲解并发请求） */
export function resourcesCacheKey(skillId: number, step: number, topic = "") {
  return topic
    ? `resources__${skillId}__step${step}__${topic}`
    : `resources__${skillId}__step${step}`;
}

/** 资源块自带的小标题。旧缓存里资源是内联在讲解里的，靠它识别，避免再追加一份 */
export const RESOURCES_HEADING = "## 参考资源";

export function hasResources(markdown: string): boolean {
  return markdown.includes(RESOURCES_HEADING);
}

/** 把独立拿到的资源块拼到讲解末尾。已有资源块（旧缓存）时原样返回，不重复追加 */
export function appendResources(markdown: string, resources: string): string {
  if (!resources || hasResources(markdown)) return markdown;
  return markdown + resources;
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
