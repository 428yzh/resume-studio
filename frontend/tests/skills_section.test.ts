import { describe, it, expect } from "vitest";

import { normalizeSkillsData, createDefaultContent } from "../core/models/section";
import { sectionHasContent, ensureSections } from "../core/services/resumeService";
import { resumeToDocBlocks } from "../core/services/docxService";
import type { Resume } from "../core/models/resume";

describe("TC-SKILLS: 专业技能区块（{items, description}）", () => {
  it("normalizeSkillsData：旧数组 / 新对象 / 空 / 脏数据都能收敛到同一种形状", () => {
    expect(normalizeSkillsData([{ id: "1", name: "React", level: "expert" }])).toEqual({
      items: [{ id: "1", name: "React", level: "expert" }],
      description: "",
    });
    expect(normalizeSkillsData({ items: [{ id: "1", name: "React", level: "expert" }], description: "精通 React" })).toEqual({
      items: [{ id: "1", name: "React", level: "expert" }],
      description: "精通 React",
    });
    expect(normalizeSkillsData(undefined)).toEqual({ items: [], description: "" });
    expect(normalizeSkillsData(null)).toEqual({ items: [], description: "" });
    expect(normalizeSkillsData("坏数据")).toEqual({ items: [], description: "" });
    expect(normalizeSkillsData({ items: "坏数据", description: 123 })).toEqual({ items: [], description: "" });
    expect(normalizeSkillsData({ items: ["坏", null, { id: "1", name: "TS", level: "advanced" }] }).items).toEqual([
      { id: "1", name: "TS", level: "advanced" },
    ]);
    expect(createDefaultContent("skills")).toEqual({ items: [], description: "" });
  });

  it("sectionHasContent：有技能或有描述都算已填写，全空才算空", () => {
    expect(sectionHasContent("skills", { items: [], description: "" })).toBe(false);
    expect(sectionHasContent("skills", { items: [], description: "   " })).toBe(false);
    expect(sectionHasContent("skills", { items: [{ id: "1", name: "React", level: "expert" }], description: "" })).toBe(true);
    expect(sectionHasContent("skills", { items: [], description: "精通 React" })).toBe(true);
  });

  it("ensureSections：旧数据里 skills 是数组时迁移成 {items, description}，新形状原样保留", () => {
    const legacySkills = [{ id: "1", name: "React", level: "expert" }];
    const oldResume = {
      id: 1, title: "t", template_id: 1, target_company: "", target_position: "",
      created_at: "", updated_at: "", sections: { skills: legacySkills },
    } as unknown as Resume;
    expect(ensureSections(oldResume).sections.skills).toEqual({ items: legacySkills, description: "" });

    const already = { items: legacySkills, description: "精通 React" };
    const newResume = { ...oldResume, sections: { skills: already } } as unknown as Resume;
    expect(ensureSections(newResume).sections.skills).toBe(already);
  });

  it("Word：有文字描述时用描述替换标签行，没描述时回退标签行", () => {
    const withDesc = resumeToDocBlocks([
      {
        key: "skills",
        title: "专业技能",
        data: { items: [{ id: "1", name: "React", level: "expert" }], description: "精通 React\n熟练使用 TypeScript" },
      },
    ]);
    expect(withDesc).toEqual([
      { kind: "section", text: "专业技能" },
      { kind: "body", text: "精通 React" },
      { kind: "body", text: "熟练使用 TypeScript" },
    ]);

    const fallback = resumeToDocBlocks([
      {
        key: "skills",
        title: "专业技能",
        data: { items: [{ id: "1", name: "React", level: "expert" }], description: "" },
      },
    ]);
    expect(fallback).toEqual([
      { kind: "section", text: "专业技能" },
      { kind: "item", text: "React（专家）" },
    ]);
  });
});
