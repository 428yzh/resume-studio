import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FloatingNote from "@web/components/FloatingNote";

/**
 * 随手记 = 轻量 Markdown 编辑器：编辑/预览切换 + 工具栏（加粗 / 标题 / 列表）。
 * 预览复用 MarkdownContent（react-markdown + remark-gfm），不再自己写解析。
 */
describe("FloatingNote markdown 编辑器", () => {
  let host: HTMLDivElement;
  let root: Root;

  const render = (initialText: string, onSave: (t: string) => void = () => {}) =>
    act(() => {
      root.render(
        <FloatingNote initialText={initialText} onSave={onSave} posKey="test_note" onClose={() => {}} />,
      );
    });

  const typeText = (value: string) => {
    const el = host.querySelector("textarea")!;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    act(() => {
      setter.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  const clickButton = (label: string) => {
    const btn = host.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement;
    expect(btn, `找不到按钮：${label}`).toBeTruthy();
    act(() => {
      btn.click();
    });
  };

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("编辑态显示 textarea；切到预览后按 Markdown 渲染，再切回恢复编辑", () => {
    render("**重点** 和列表\n- 第一项");

    expect(host.querySelector("textarea")).toBeTruthy();
    clickButton("预览");
    expect(host.querySelector("textarea")).toBeNull();
    expect(host.querySelector("strong")?.textContent).toBe("重点");
    expect(host.querySelector("li")?.textContent).toBe("第一项");

    clickButton("编辑");
    expect(host.querySelector("textarea")).toBeTruthy();
  });

  it("加粗按钮：有选区时用 ** 包裹选区，无选区时插入空加粗并把光标放中间", () => {
    render("hello world");
    const el = host.querySelector("textarea")!;
    el.setSelectionRange(6, 11); // "world"
    clickButton("加粗");
    expect(el.value).toBe("hello **world**");

    const el2 = host.querySelector("textarea")!;
    el2.setSelectionRange(0, 0);
    clickButton("加粗");
    expect(el2.value).toBe("****hello **world**");
    expect(el2.selectionStart).toBe(2);
  });

  it("标题 / 无序列表 / 有序列表按钮：在当前行行首加前缀（已存在则不重复加）", () => {
    render("第一行\n第二行");
    const el = host.querySelector("textarea")!;
    el.setSelectionRange(5, 5); // 第二行行首附近
    clickButton("标题");
    expect(el.value).toBe("第一行\n# 第二行");

    clickButton("标题"); // 再点不重复
    expect(el.value).toBe("第一行\n# 第二行");

    const el2 = host.querySelector("textarea")!;
    el2.setSelectionRange(0, 0);
    clickButton("无序列表");
    expect(el2.value).toBe("- 第一行\n# 第二行");

    const el3 = host.querySelector("textarea")!;
    el3.setSelectionRange(0, 0);
    clickButton("有序列表");
    expect(el3.value).toBe("1. - 第一行\n# 第二行");
  });

  it("编辑后 400ms 防抖自动保存（原有待存逻辑保留）", () => {
    vi.useFakeTimers();
    try {
      const onSave = vi.fn();
      render("旧内容", onSave);
      typeText("新内容 **加粗**");
      // 初始挂载也会触发一次 onSave("旧内容")，等它先跑完
      act(() => { vi.advanceTimersByTime(400); });
      onSave.mockClear();
      typeText("新内容 **加粗** 敲完");
      act(() => { vi.advanceTimersByTime(400); });
      expect(onSave).toHaveBeenLastCalledWith("新内容 **加粗** 敲完");
    } finally {
      vi.useRealTimers();
    }
  });
});
