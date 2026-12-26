import { beforeEach, describe, expect, it } from "vitest";
import {
  listUserTopicsForSkill,
  loadUserTopics,
  saveUserTopics,
  userTopicsKeyOf,
} from "@core/services/userTopics";

describe("用户自加主题存储", () => {
  beforeEach(() => localStorage.clear());

  it("key 按用户 / 技能 / 单元隔离", () => {
    expect(userTopicsKeyOf(3, 27, "3")).toBe("user_topics__u3__27__3");
    expect(userTopicsKeyOf(undefined, 27, "3")).toBe("user_topics__uanon__27__3");
  });

  it("读写往返，坏数据返回空数组", () => {
    const key = userTopicsKeyOf(1, 27, "3");
    saveUserTopics(key, ["LLM wiki", "多跳问答"]);
    expect(loadUserTopics(key)).toEqual(["LLM wiki", "多跳问答"]);

    localStorage.setItem(key, "{not json");
    expect(loadUserTopics(key)).toEqual([]);
  });

  it("按技能列出并分组，忽略其他用户 / 其他技能", () => {
    saveUserTopics(userTopicsKeyOf(1, 27, "3"), ["LLM wiki"]);
    saveUserTopics(userTopicsKeyOf(1, 27, "4,5"), ["多跳问答"]);
    saveUserTopics(userTopicsKeyOf(1, 28, "3"), ["别的技能"]);
    saveUserTopics(userTopicsKeyOf(2, 27, "3"), ["别人的"]);

    expect(listUserTopicsForSkill(1, 27)).toEqual([
      { unitKey: "3", titles: ["LLM wiki"] },
      { unitKey: "4,5", titles: ["多跳问答"] },
    ]);
  });
});
