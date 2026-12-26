import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import SectionForm from "@web/components/SectionForm";

describe("SectionForm 描述字段的 Markdown 实时预览", () => {
  let host: HTMLDivElement | null = null;
  let root: ReturnType<typeof createRoot> | null = null;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterEach(() => {
    if (root) act(() => root!.unmount());
    host?.remove();
    host = null;
    root = null;
  });

  const draw = (content: string) => {
    if (!host) {
      host = document.createElement("div");
      document.body.appendChild(host);
      root = createRoot(host);
    }
    act(() => {
      root!.render(
        <SectionForm sectionKey="summary" data={{ content }} onChange={() => {}} />,
      );
    });
    return host;
  };

  it("列表和加粗在编辑区下方立刻渲染，不必切到预览页", () => {
    const el = draw("- 把 **加载耗时** 降了 40%");
    expect(el.querySelector("textarea")?.value).toBe("- 把 **加载耗时** 降了 40%");
    expect(el.textContent).toContain("预览");
    const strong = el.querySelector("strong");
    expect(strong?.textContent).toBe("加载耗时");
    expect(el.textContent).toContain("•");
  });

  it("清空内容后预览消失", () => {
    const el = draw("");
    expect(el.textContent).not.toContain("预览");
    expect(el.querySelector("strong")).toBeNull();
  });
});
