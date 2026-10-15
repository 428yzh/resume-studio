import { describe, it, expect, vi, beforeEach } from "vitest";
import { TOURS, tourSeen, markTourSeen, tourSeenKey, LEGACY_TOUR_SEEN_KEY } from "../core/services/onboarding";

describe("TC-TOUR-001: 导览注册表", () => {
  it("每个导览步骤非空、每步有标题正文、同导览内锚点不重复", () => {
    for (const [id, steps] of Object.entries(TOURS)) {
      expect(steps.length, `${id} 步骤数`).toBeGreaterThan(0);
      const anchors = steps.filter((s) => s.anchor).map((s) => s.anchor);
      expect(new Set(anchors).size, `${id} 锚点重复`).toBe(anchors.length);
      for (const s of steps) {
        expect(s.title.length, `${id} 缺标题`).toBeGreaterThan(0);
        expect(s.body.length, `${id} 缺正文`).toBeGreaterThan(0);
      }
    }
  });

  it("welcome：欢迎步在首（无锚点）、建简历按钮在末（导览落在真正要点的按钮上收尾）", () => {
    const steps = TOURS.welcome;
    expect(steps[0].anchor).toBeNull();
    expect(steps[steps.length - 1].anchor).toBe("create-resume");
  });

  it("jd-result：全带锚点（结果页导览没有居中步）", () => {
    expect(TOURS["jd-result"].every((s) => s.anchor)).toBe(true);
  });
});

describe("TC-TOUR-002: 按导览 id 隔离的「看过」标记", () => {
  beforeEach(() => localStorage.clear());

  it("默认没看过；标记后键名固定 onboarding__tour__{id}", () => {
    expect(tourSeen("welcome")).toBe(false);
    markTourSeen("welcome");
    expect(tourSeen("welcome")).toBe(true);
    expect(localStorage.getItem(tourSeenKey("welcome"))).toBe("1");
  });

  it("标记一个导览不影响另一个（看过 welcome 不挡 jd-result，反之亦然）", () => {
    markTourSeen("welcome");
    expect(tourSeen("jd-result")).toBe(false);
    localStorage.clear();
    markTourSeen("jd-result");
    expect(tourSeen("welcome")).toBe(false);
  });

  it("旧单键迁移：只种旧键时 welcome 当看过（老用户不重弹落地页导览）", () => {
    localStorage.setItem(LEGACY_TOUR_SEEN_KEY, "1");
    expect(tourSeen("welcome")).toBe(true);
  });

  it("localStorage 存不了时当看过（否则禁 localStorage 的浏览器每次刷新都弹）", () => {
    const spy = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    expect(tourSeen("welcome")).toBe(true);
    spy.mockRestore();
  });
});
