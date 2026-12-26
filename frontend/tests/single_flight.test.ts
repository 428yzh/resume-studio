import { describe, it, expect } from "vitest";
import { singleFlight } from "../core/api/singleFlight";

describe("TC-SINGLEFLIGHT: 连点防护", () => {
  let calls = 0;
  const delayed = <T,>(value: T, ms = 5) =>
    new Promise<T>((resolve) => {
      setTimeout(() => {
        calls += 1;
        resolve(value);
      }, ms);
    });

  it("同一 key 并发调用复用同一个 Promise，只执行一次", async () => {
    calls = 0;
    const [a, b] = await Promise.all([
      singleFlight("same", () => delayed(1)),
      singleFlight("same", () => delayed(2)),
    ]);
    expect(calls).toBe(1);
    expect(a).toBe(1);
    expect(b).toBe(1); // 第二次拿到的是第一次的结果，不会各自请求
  });

  it("失败也会释放 key，重试能真的再发一次", async () => {
    await expect(singleFlight("fail", () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    calls = 0;
    await expect(singleFlight("fail", () => delayed(3))).resolves.toBe(3);
    expect(calls).toBe(1);
  });

  it("不同 key 互不阻塞", async () => {
    calls = 0;
    const [a, b] = await Promise.all([
      singleFlight("a", () => delayed(1)),
      singleFlight("b", () => delayed(2)),
    ]);
    expect([a, b]).toEqual([1, 2]);
    expect(calls).toBe(2);
  });
});
