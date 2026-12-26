import { beforeEach, describe, expect, it } from "vitest";
import { loadLastUnit, saveLastUnit } from "@core/services/lastUnit";

describe("最后打开的单元", () => {
  beforeEach(() => localStorage.clear());

  it("按用户 + 技能隔离，读回最近一次", () => {
    saveLastUnit(1, 27, { step: 3, title: "切分与索引构建" });
    expect(loadLastUnit(1, 27)).toEqual({ step: 3, title: "切分与索引构建" });
    expect(loadLastUnit(2, 27)).toBeNull();
    expect(loadLastUnit(1, 28)).toBeNull();
  });

  it("坏数据 / 缺记录返回 null", () => {
    localStorage.setItem("last_unit__u1__27", "{oops");
    expect(loadLastUnit(1, 27)).toBeNull();
    expect(loadLastUnit(undefined, 27)).toBeNull();
  });
});
