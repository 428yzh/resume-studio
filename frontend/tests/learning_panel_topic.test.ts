import { describe, it, expect } from "vitest";
import { railContentKeys, toggleTopic } from "@web/components/LearningPanel";

/* 打开 / 切换「深入了解知识点」后，上面单元概述里的问一问便签不能从便签栏消失；再点一次知识点可收起 */
describe("TC-LEARN-RAIL: 便签栏跟随的内容块", () => {
  it("没开知识点：只看单元概述的便签", () => {
    expect(railContentKeys(null, null, "main", "topicA")).toEqual(["main"]);
  });

  it("打开了知识点：单元概述 + 该知识点的便签都显示（概述的不会消失）", () => {
    expect(railContentKeys(null, "A", "main", "topicA")).toEqual(["main", "topicA"]);
    expect(railContentKeys(null, "B", "main", "topicB")).toEqual(["main", "topicB"]);
  });

  it("进了便签嵌套页：只看该便签页的", () => {
    expect(railContentKeys("n1", "A", "main", "topicA")).toEqual(["note:n1"]);
  });
});

describe("TC-LEARN-TOPIC-TOGGLE: 深入讲解再点一次收起", () => {
  it("未打开 → 打开；再点同一个 → 收起；点另一个 → 切换", () => {
    expect(toggleTopic(null, "A")).toBe("A");
    expect(toggleTopic("A", "A")).toBeNull();
    expect(toggleTopic("A", "B")).toBe("B");
  });
});
