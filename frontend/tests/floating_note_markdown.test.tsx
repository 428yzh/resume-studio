import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FloatingNote from "@web/components/FloatingNote";

/**
 * 随手记 = 实时渲染 Markdown 编辑器：
 * 光标所在行显示源格式（`## 标题`），其它行实时渲染；换行 / 点别的行就渲染上一行。
 */
describe("FloatingNote 实时渲染 Markdown 编辑器", () => {
  let host: HTMLDivElement;
  let root: Root;

  const render = (initialText: string, onSave: (t: string) => void = () => {}) =>
    act(() => {
      root.render(
        <FloatingNote initialText={initialText} onSave={onSave} posKey="test_note" onClose={() => {}} />,
      );
    });

  const activeTextarea = () => host.querySelector("textarea")!;

  const typeRaw = (value: string) => {
    const el = activeTextarea();
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    act(() => {
      setter.call(el, value);
      el.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };

  const key = (k: string) => {
    const el = activeTextarea();
    act(() => {
      el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
    });
  };

  const clickButton = (label: string) => {
    const btn = host.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement;
    expect(btn, `找不到按钮：${label}`).toBeTruthy();
    act(() => {
      btn.click();
    });
  };

  const clickRenderedLine = (idx: number) => {
    const el = host.querySelector(`[data-note-line="${idx}"]`) as HTMLElement;
    expect(el, `找不到已渲染行：${idx}`).toBeTruthy();
    act(() => {
      el.click();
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

  it("当前行是源格式、其它行实时渲染；点已渲染行切换为编辑该行", () => {
    render("## 标题\n**粗体** 正文");

    // 第 1 行是活动行：textarea 里是原文，尚未渲染成 h2
    expect(activeTextarea().value).toBe("## 标题");
    expect(host.querySelector("h2")).toBeNull();
    // 第 2 行已渲染
    expect(host.querySelector("strong")?.textContent).toBe("粗体");

    clickRenderedLine(1);
    // 第 2 行变成源格式编辑，第 1 行渲染出 h2
    expect(activeTextarea().value).toBe("**粗体** 正文");
    expect(host.querySelector("h2")?.textContent).toBe("标题");
  });

  it("回车在光标处拆行并进入下一行；行首 Backspace 合并回上一行", () => {
    render("hello world");
    const el = activeTextarea();
    el.setSelectionRange(5, 5);
    key("Enter");
    expect(activeTextarea().value).toBe(" world");
    expect(activeTextarea().selectionStart).toBe(0);
    // 上半句已渲染
    expect(host.querySelector('[data-note-line="0"]')?.textContent).toBe("hello");

    key("Backspace"); // 光标在行首
    expect(activeTextarea().value).toBe("hello world");
    expect(activeTextarea().selectionStart).toBe(5);
  });

  it("工具栏只作用于当前行：加粗选区 / 行首加标题前缀（已存在不重复）", () => {
    render("第一行");
    activeTextarea().setSelectionRange(0, 3);
    clickButton("加粗");
    expect(activeTextarea().value).toBe("**第一行**");
    clickButton("标题");
    expect(activeTextarea().value).toBe("# **第一行**");
    clickButton("标题");
    expect(activeTextarea().value).toBe("# **第一行**");
  });

  it("上下方向键切换活动行，并按列号定位光标", () => {
    render("第一行\n第二行内容");
    activeTextarea().setSelectionRange(1, 1);
    key("ArrowDown");
    expect(activeTextarea().value).toBe("第二行内容");
    expect(activeTextarea().selectionStart).toBe(1);
    key("ArrowUp");
    expect(activeTextarea().value).toBe("第一行");
    expect(activeTextarea().selectionStart).toBe(1);
  });

  it("保存回写（initialText 跟着更新）后光标仍停在当前行，不跳回第一行", () => {
    vi.useFakeTimers();
    try {
      function Host() {
        const [text, setText] = useState("第一行\n第二行");
        return <FloatingNote initialText={text} onSave={(t) => setText(t)} posKey="test_note" onClose={() => {}} />;
      }
      act(() => root.render(<Host />));
      clickRenderedLine(1);
      activeTextarea().setSelectionRange(3, 3);
      typeRaw("第二行改");
      act(() => { vi.advanceTimersByTime(400); }); // 防抖触发 onSave → 父组件回写 initialText
      expect(activeTextarea().value).toBe("第二行改");
      expect(host.querySelector('[data-note-line="0"]')?.textContent).toBe("第一行");
    } finally {
      vi.useRealTimers();
    }
  });

  it("编辑后 400ms 防抖自动保存整篇文本（含换行）", () => {
    vi.useFakeTimers();
    try {
      const onSave = vi.fn();
      render("旧内容", onSave);
      act(() => { vi.advanceTimersByTime(400); }); // 初始挂载那一次
      onSave.mockClear();
      typeRaw("新内容 **加粗**");
      activeTextarea().setSelectionRange(activeTextarea().value.length, activeTextarea().value.length);
      key("Enter");
      key("Backspace"); // 触发 lines 变化，但最终文本回到加入后的值
      act(() => { vi.advanceTimersByTime(400); });
      expect(onSave).toHaveBeenLastCalledWith("新内容 **加粗**");
    } finally {
      vi.useRealTimers();
    }
  });
});
