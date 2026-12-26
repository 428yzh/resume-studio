import { describe, expect, it } from "vitest";
import { descendantIds, type Annotation } from "@core/stores/annotationStore";

const note = (id: string, parentId: string | null): Annotation => ({
  id, parentId, anchor: null, title: id, messages: [], streaming: false, error: null, createdAt: 0,
});

describe("descendantIds", () => {
  it("包含自身与整棵子树，不误伤兄弟节点", () => {
    const list = [
      note("a", null),
      note("b", "a"),
      note("c", "b"),
      note("d", "a"),
      note("e", null),
    ];
    expect([...descendantIds(list, "a")].sort()).toEqual(["a", "b", "c", "d"]);
    expect([...descendantIds(list, "b")].sort()).toEqual(["b", "c"]);
    expect([...descendantIds(list, "e")]).toEqual(["e"]);
  });
});
