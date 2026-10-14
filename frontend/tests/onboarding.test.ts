import { describe, it, expect, beforeEach } from "vitest";
import { buildTourSteps, tourSeen, markTourSeen, TOUR_SEEN_KEY } from "../core/services/onboarding";

describe("TC-TOUR-001: buildTourSteps 步骤构成", () => {
  it("欢迎步在首（无锚点）、建简历按钮在末（导览落在真正要点的按钮上收尾）", () => {
    const steps = buildTourSteps();
    expect(steps[0].anchor).toBeNull();
    expect(steps[steps.length - 1].anchor).toBe("create-resume");
  });

  it("有锚点的步 anchor 唯一，且每步都有标题和正文", () => {
    const steps = buildTourSteps();
    const anchors = steps.filter((s) => s.anchor).map((s) => s.anchor);
    expect(new Set(anchors).size).toBe(anchors.length);
    for (const s of steps) {
      expect(s.title.length).toBeGreaterThan(0);
      expect(s.body.length).toBeGreaterThan(0);
    }
  });
});

describe("TC-TOUR-002: tourSeen / markTourSeen", () => {
  beforeEach(() => localStorage.clear());

  it("默认没看过；标记后 tourSeen 为 true，标记键固定", () => {
    expect(tourSeen()).toBe(false);
    markTourSeen();
    expect(tourSeen()).toBe(true);
    expect(localStorage.getItem(TOUR_SEEN_KEY)).toBe("1");
  });
});
