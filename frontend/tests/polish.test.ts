import { describe, it, expect } from "vitest";
import { buildPolishTargets, applyPolishTarget, cleanPolishResult, charCount, diffSegments, buildResumeContext } from "../core/services/polish";
import type { Sections } from "../core/models/section";

const sections = {
  header: { name: "张三", email: "", phone: "", location: "", title: "" },
  summary: { content: "5 年前端经验" },
  experience: [
    { id: "e1", company: "A 公司", position: "前端", start_date: "2020-01-01", end_date: "", current: true, description: "负责官网开发" },
    { id: "e2", company: "B 公司", position: "后端", start_date: "2018-01-01", end_date: "2019-12-01", current: false, description: "" },
  ],
  projects: [
    { id: "p1", name: "电商后台", role: "前端负责人", tech_stack: "Vue, Node", description: "订单管理", url: "" },
  ],
} as unknown as Sections;

describe("TC-POLISH-001: buildPolishTargets", () => {
  it("只取摘要 / 有描述的经历 / 有描述的项目，空描述跳过", () => {
    const targets = buildPolishTargets(sections);
    expect(targets.map((t) => t.id)).toEqual(["summary", "experience:0", "project:0"]);
    expect(targets[0].title).toBe("个人摘要");
    expect(targets[1].context).toContain("A 公司");
    expect(targets[1].context).toContain("至今");
    expect(targets[2].context).toContain("技术栈：Vue, Node");
  });

  it("全空时返回空数组", () => {
    expect(buildPolishTargets({})).toEqual([]);
  });
});

describe("TC-POLISH-002: applyPolishTarget", () => {
  it("摘要整块替换", () => {
    const next = applyPolishTarget(sections, buildPolishTargets(sections)[0], "新摘要");
    expect(next.summary?.content).toBe("新摘要");
    expect(next.experience?.[0].description).toBe("负责官网开发");
  });

  it("经历 / 项目按下标写回，不动其他条目", () => {
    const targets = buildPolishTargets(sections);
    const exp = applyPolishTarget(sections, targets[1], "新经历");
    expect(exp.experience?.map((e) => e.description)).toEqual(["新经历", ""]);

    const proj = applyPolishTarget(sections, targets[2], "新项目");
    expect(proj.projects?.[0].description).toBe("新项目");
    expect(proj.experience).toBe(sections.experience);
  });
});

describe("TC-POLISH-003: cleanPolishResult", () => {
  it("去掉列表符号 / 序号 / 空行", () => {
    expect(cleanPolishResult("- 第一条\n\n2. 第二条\n• 第三条\n")).toBe("第一条\n第二条\n第三条");
  });

  it("保留正文里的减号（不是行首列表符号）", () => {
    expect(cleanPolishResult("性能提升 50%-60%")).toBe("性能提升 50%-60%");
  });
});

describe("TC-POLISH-004: diffSegments", () => {
  it("完全相同：全部未改动，拼回原文", () => {
    const segs = diffSegments("负责官网开发", "负责官网开发");
    expect(segs.every((s) => !s.changed)).toBe(true);
    expect(segs.map((s) => s.text).join("")).toBe("负责官网开发");
  });

  it("中文改写：相邻改动合成一段，未动的原样保留", () => {
    expect(diffSegments("负责官网开发", "主导官网开发")).toEqual([
      { text: "主导", changed: true },
      { text: "官网开发", changed: false },
    ]);
  });

  it("英文按整词比对，新增词单独标出且不含首尾空白", () => {
    const segs = diffSegments("led the website", "led the new website");
    expect(segs.map((s) => s.text).join("")).toBe("led the new website");
    expect(segs.filter((s) => s.changed).map((s) => s.text)).toEqual(["new"]);
  });
});

describe("TC-POLISH-005: charCount", () => {
  it("不算空白，中英文都按字符数", () => {
    expect(charCount("性能 提升 50%")).toBe(7);
    expect(charCount("hello world")).toBe(10);
  });
});

describe("TC-POLISH-006: buildResumeContext", () => {
  it("汇总经历与项目（公司 / 职位 / 技术栈 / 描述）", () => {
    const ctx = buildResumeContext(sections);
    expect(ctx).toContain("经历：A 公司 · 前端");
    expect(ctx).toContain("负责官网开发");
    expect(ctx).toContain("经历：B 公司 · 后端");
    expect(ctx).toContain("项目：电商后台 · 前端负责人 · 技术栈：Vue, Node");
    expect(ctx).toContain("订单管理");
  });

  it("空区块返回空串，超长内容截断", () => {
    expect(buildResumeContext({})).toBe("");
    const long = {
      projects: Array.from({ length: 20 }, (_, i) => ({
        id: `p${i}`, name: `项目${i}`, role: "开发", tech_stack: "React", description: "做".repeat(500), url: "",
      })),
    } as unknown as Sections;
    const ctx = buildResumeContext(long);
    expect(ctx.length).toBeLessThanOrEqual(1600);
    expect(ctx.endsWith("…")).toBe(true);
  });
});
