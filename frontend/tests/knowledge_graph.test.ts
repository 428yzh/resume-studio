import { describe, it, expect } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import KnowledgeGraph, {
  coverageOf, deepGroups, leafStateOf,
} from "../web/components/KnowledgeGraph";
import { branchProgress } from "../core/models/skill";
import type { GraphNode, NodeScore } from "../core/models/skill";

/* 「左干右枝」图谱：结构、四态判定、两个进度数都靠纯函数算，
   算错不会报错、只会把「听过」画成「能讲清」—— 用户照着它决定学不学。 */

const n = (id: string, ...kids: GraphNode[]): GraphNode => ({ id, title: `节点${id}`, children: kids });
const deepTree = [n("1", n("1.1", n("1.1.1"), n("1.1.2")), n("1.2"))];
const row = (p: Partial<NodeScore>): NodeScore => ({ score: null, answered: 0, own: 0, ...p });

describe("TC-GRAPH-VIZ-001: 叶片四态", () => {
  it("费曼覆盖 > 提及 > 自评，优先级从高到低", () => {
    const scores = { "1.1": row({ covered: true }) };
    // 客观证据优先：自评 2 但费曼只算提及 → 黄（探测器只能证伪）
    expect(leafStateOf("1.1", scores, { "1.1": 2 })).toBe("verified");
    expect(leafStateOf("9", {}, {}, new Set(["9"]))).toBe("heard");
    expect(leafStateOf("9", {}, { "9": 2 }, new Set(["9"]))).toBe("heard");
    expect(leafStateOf("9", {}, { "9": 2 })).toBe("self");
    expect(leafStateOf("9", {}, { "9": 1 })).toBe("heard");
    expect(leafStateOf("9", {}, { "9": 0 })).toBe("none");
    expect(leafStateOf("9")).toBe("none");
  });
});

describe("TC-GRAPH-VIZ-002: 已掌握 / 费曼已验证（分母 = 已自测）", () => {
  const tree = [n("1", n("1.1"), n("1.2"), n("1.3")), n("2")];

  it("自评「能讲清」算已掌握但不算已验证；分母只数自测过的", () => {
    // 1.1 能讲清 / 1.2 听过 → 已自测 2 个，其中 1 个已掌握；1.3 和主题 2 没自测，不进分母
    const p = coverageOf(tree, {}, { "1.1": 2, "1.2": 1 });
    expect(p).toEqual({ mastered: 1, verified: 0, total: 2, totalAll: 4, pct: 50 });
  });

  it("费曼覆盖两个都算（覆盖会回写自评，所以天然在分母里）", () => {
    const scores = { "1.1": row({ covered: true }), "1.3": row({ covered: true }) };
    const p = coverageOf(tree, scores, { "1.1": 2, "1.3": 2 });
    expect(p).toEqual({ mastered: 2, verified: 2, total: 2, totalAll: 4, pct: 100 });
  });

  it("没自测就不进分母：全新图谱是 0/0，不是 0/4", () => {
    expect(coverageOf(tree, {}, {})).toEqual({ mastered: 0, verified: 0, total: 0, totalAll: 4, pct: 0 });
  });

  it("无子点主题：有直接证据才算一个单元", () => {
    const p = coverageOf(tree, { "2": row({ own: 1 }) }, {});
    expect(p).toEqual({ mastered: 1, verified: 1, total: 1, totalAll: 4, pct: 100 });
  });

  it("空图谱不除零", () => {
    expect(coverageOf([], {})).toEqual({ mastered: 0, verified: 0, total: 0, totalAll: 0, pct: 0 });
  });

  it("单根枝条的 k/n 与整树同口径", () => {
    const p = branchProgress(tree[0], {}, { "1.2": 2 });
    expect(p).toEqual({ mastered: 1, verified: 0, total: 1, totalAll: 3, pct: 100 });
  });
});

describe("TC-GRAPH-VIZ-003: 结构", () => {
  it("第四层按父节点分组取出（在枝条下方展示）", () => {
    const groups = deepGroups(deepTree);
    expect(groups.map((g) => g.parent.id)).toEqual(["1.1"]);
    expect(groups[0].nodes.map((x) => x.id)).toEqual(["1.1.1", "1.1.2"]);
    expect(deepGroups([n("1", n("1.1"))])).toEqual([]);
  });
});

describe("TC-GRAPH-VIZ-004: 渲染", () => {
  const tree = [n("1", n("1.1"), n("1.2")), n("2")];

  it("画出树根进度与两根枝条的 k/n（分母是已自测）", () => {
    const html = renderToStaticMarkup(createElement(KnowledgeGraph, {
      nodes: tree,
      selfAssessment: { "1.1": 2 },
    }));
    expect(html).toContain('data-testid="knowledge-graph"');
    // 只自测了 1.1 → 已掌握 1/1；主题 2 没自测，不参与
    expect(html).toContain("已掌握 1 / 1");
    expect(html).toContain("费曼已验证 0 / 1");
    expect(html).toContain("已掌握 1/1");
  });

  it("一个都没自评时明说「还没有进度」，不显示 0/0", () => {
    const html = renderToStaticMarkup(createElement(KnowledgeGraph, { nodes: tree }));
    expect(html).toContain("还没有进度");
    expect(html).not.toContain("已掌握 0 / 0");
  });

  it("叶片可访问名带上状态（读屏与测试都靠它）", () => {
    const html = renderToStaticMarkup(createElement(KnowledgeGraph, {
      nodes: tree,
      scores: { "1.1": row({ covered: true }) },
      selfAssessment: { "1.2": 2 },
    }));
    expect(html).toContain("节点1.1 · 费曼已验证");
    expect(html).toContain("节点1.2 · 自评能讲清");
  });

  it("传了 onRate 才可点（只读预览不挂 click）", () => {
    const readOnly = renderToStaticMarkup(createElement(KnowledgeGraph, { nodes: tree }));
    expect(readOnly).not.toContain("点击切换");
    const editable = renderToStaticMarkup(createElement(KnowledgeGraph, {
      nodes: tree, onRate: () => {},
    }));
    expect(editable).toContain("点击切换");
  });

  it("第四层节点渲染在枝条下方", () => {
    const html = renderToStaticMarkup(createElement(KnowledgeGraph, { nodes: deepTree }));
    expect(html).toContain('data-testid="deep-nodes"');
    expect(html).toContain("节点1.1：");
    expect(html).toContain("节点1.1.1");
  });

  it("树根总分按来源叫对名字：费曼叫「掌握度」，混合叫「参考分」", () => {
    const feynman = renderToStaticMarkup(createElement(KnowledgeGraph, {
      nodes: tree, scores: { "1": row({ score: 72, source: "feynman" }) },
    }));
    expect(feynman).toContain("掌握度 72");

    const mixed = renderToStaticMarkup(createElement(KnowledgeGraph, {
      nodes: tree, scores: { "1": row({ score: 60, source: "mixed" }) },
    }));
    expect(mixed).toContain("参考分 60");
  });
});
