/**
 * localStorage 缓存（带 { value, cached_at } 信封，兼容早期直接存原文的格式）。
 * 原来是 LearningPanel 里的私有函数，JD 技能题也要缓存后抽出来共用 —— 一份实现，多处调用。
 */
export function cacheGet(key: string): string | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    try {
      const entry = JSON.parse(raw);
      if (entry && typeof entry === "object" && "value" in entry) {
        return entry.value ?? null;
      }
    } catch { /* 旧格式：直接存的原文 */ }
    return raw;
  } catch {
    return null;
  }
}

export function cacheSet(key: string, value: string) {
  try {
    localStorage.setItem(key, JSON.stringify({ value, cached_at: Date.now() }));
  } catch { /* 存不了就算了：最多下次重新请求 */ }
}

/** 读结构化缓存：解析不了（旧格式/手改过）当没缓存 */
export function cacheGetJSON<T>(key: string): T | null {
  const raw = cacheGet(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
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
