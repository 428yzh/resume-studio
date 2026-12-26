import { describe, it, expect } from "vitest";
import { learningEntries } from "../web/components/LearningPanel";
import type { GraphNode } from "../core/models/skill";

/* TC-LEARN-ENTRY：深入讲解入口列表 = 渲染按钮和恢复缓存的**同一份来源**。
   过去恢复缓存只按 AI 关键词遍历，图谱子点标题对不上 → 退出单元再进来只剩一条。 */

const n = (id: string, title: string, ...kids: GraphNode[]): GraphNode => ({ id, title, children: kids });

describe("TC-LEARN-ENTRY: 深入讲解入口", () => {
  it("有图谱块时按块的子节点出入口（标题 + nodeId），AI 关键词不参与", () => {
    const block = [n("1", "主题一", n("1.1", "数据清洗"), n("1.2", "元数据"))];
    expect(learningEntries(block, ["完全不相干的词"])).toEqual([
      { title: "数据清洗", nodeId: "1.1" },
      { title: "元数据", nodeId: "1.2" },
    ]);
  });

  it("没图谱时退回概述自产的关键词（无 nodeId）", () => {
    expect(learningEntries([], ["A", "B"])).toEqual([{ title: "A" }, { title: "B" }]);
  });
});
