import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AutoGrowTextarea } from "@web/components/LearningPanel";

// jsdom 不做排版，scrollHeight 恒为 0 —— 用「每行 20px」模拟，验证缩回逻辑本身
describe("AutoGrowTextarea", () => {
  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    Object.defineProperty(HTMLTextAreaElement.prototype, "scrollHeight", {
      configurable: true,
      get(this: HTMLTextAreaElement) {
        return this.value ? this.value.split("\n").length * 20 : 20;
      },
    });
  });

  afterEach(() => {
    delete (HTMLTextAreaElement.prototype as { scrollHeight?: number }).scrollHeight;
  });

  it("内容变短 / 清空时高度跟着缩回（之前的 bug：只长不缩，留下空白行）", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const draw = (value: string) =>
      act(() => {
        root.render(<AutoGrowTextarea value={value} onChange={() => {}} />);
      });

    draw("a\nb\nc");
    const el = host.querySelector("textarea")!;
    expect(el.style.height).toBe("60px");

    draw("");
    expect(el.style.height).toBe("20px");

    draw("x");
    expect(el.style.height).toBe("20px");

    act(() => root.unmount());
    host.remove();
  });
});
