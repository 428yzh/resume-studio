/** 页面级学习上下文覆盖：路由只能给出默认标签，具体标题由页面自己设。
 *  带 path 是为了页面卸载后残留的覆盖不会算到别的路由上。 */
export interface StudyFocus {
  path: string;
  key: string;
  label: string;
}

let current: StudyFocus | null = null;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((fn) => fn());
}

export function getStudyFocus(): StudyFocus | null {
  return current;
}

export function setStudyFocus(focus: StudyFocus): void {
  current = focus;
  emit();
}

/** 只在仍是这个路由时清掉，避免把新页面的覆盖误删 */
export function clearStudyFocus(path?: string): void {
  if (path && current?.path !== path) return;
  current = null;
  emit();
}

export function subscribeStudyFocus(cb: () => void): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}
