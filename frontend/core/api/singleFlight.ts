/**
 * 同一 key 的请求在返回前复用同一个 Promise —— 防连点 / StrictMode 双跑造成重复落库。
 *
 * 用于「点一次就多一条数据」的动作（JD 分析、AI 出题、建场次、开房间、交卷…）。
 * 成功和失败都会释放 key：失败后重试必须能真的再发一次。
 */
const inFlight = new Map<string, Promise<unknown>>();

export function singleFlight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const running = inFlight.get(key) as Promise<T> | undefined;
  if (running) return running;
  const task = fn().finally(() => {
    inFlight.delete(key);
  });
  inFlight.set(key, task);
  return task;
}
