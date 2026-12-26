import { describe, expect, it } from "vitest";
import { mergeTopicEntries, normalizeTopicTitle } from "@web/components/LearningPanel";

describe("自加主题合并", () => {
  it("保留图谱入口，自加项去重后追加并带标记", () => {
    const graph = [
      { title: "文本切分策略", nodeId: "3.1" },
      { title: "嵌入模型选型与适配", nodeId: "3.2" },
    ];
    const merged = mergeTopicEntries(graph, [" 文本切分策略 ", "LLM wiki", "llm WIKI"]);
    expect(merged).toEqual([
      { title: "文本切分策略", nodeId: "3.1" },
      { title: "嵌入模型选型与适配", nodeId: "3.2" },
      { title: "LLM wiki", selfAdded: true },
    ]);
  });

  it("归一化忽略大小写与空白", () => {
    expect(normalizeTopicTitle(" LLM  Wiki ")).toBe("llmwiki");
  });
});
