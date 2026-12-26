import { describe, expect, it } from "vitest";
import { parseMarkdownBlocks, markdownToPlain } from "@core/services/markdown";

describe("简历 Markdown 解析", () => {
  it("一行一个块，空行丢弃", () => {
    const blocks = parseMarkdownBlocks("第一行\n\n第二行");
    expect(blocks.map((b) => b.kind)).toEqual(["paragraph", "paragraph"]);
    expect(blocks[1].runs[0].text).toBe("第二行");
  });

  it("识别无序 / 有序列表与标题", () => {
    const blocks = parseMarkdownBlocks("- 做了一件事\n- 又做了一件\n1. 第一步\n2) 第二步\n## 小节");
    expect(blocks.map((b) => b.kind)).toEqual(["bullet", "bullet", "ordered", "ordered", "heading"]);
    expect(blocks[2]).toMatchObject({ order: 1, runs: [{ text: "第一步" }] });
    expect(blocks[4].runs[0].text).toBe("小节");
  });

  it("加粗拆成独立 run", () => {
    const [block] = parseMarkdownBlocks("把 **加载耗时** 降了 40%");
    expect(block.runs).toEqual([
      { text: "把 " },
      { text: "加载耗时", bold: true },
      { text: " 降了 40%" },
    ]);
  });

  it("普通行不会被当成列表（2024.01 这种日期）", () => {
    const blocks = parseMarkdownBlocks("2024.01 入职负责人");
    expect(blocks[0].kind).toBe("paragraph");
  });

  it("纯文本导出保留列表前缀、去掉加粗符", () => {
    expect(markdownToPlain("- **React** 重构\n1. 上线")).toBe("• React 重构\n1. 上线");
  });
});
