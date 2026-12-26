import type { Resume } from "@core/models/resume";
import type { Sections } from "@core/models/section";
import { SECTION_FORM_CONFIGS, normalizeSkillsData } from "@core/models/section";
import type { HeaderData, SummaryData, ExperienceItem, EducationItem, SkillItem, ProjectItem, CertificationItem, LanguageItem } from "@core/models/section";
import type { JDAnalysis, GapAnalysis } from "@core/models/jd";

/** sections JSON 里存区块自定义顺序的保留键 —— 不是区块类型，别当区块渲染 */
export const SECTION_ORDER_KEY = "__order";

/** 按保存的顺序排 keys；没排到的（新增区块 / 换了模板）保持原序补在后面 */
export function orderSectionKeys(keys: string[], order?: unknown): string[] {
  if (!Array.isArray(order)) return keys;
  // 过滤掉已删除的区块 / 非字符串，脏数据不能让区块消失
  const saved = (order as unknown[]).filter((k): k is string => typeof k === "string" && keys.includes(k));
  return [...saved, ...keys.filter((k) => !saved.includes(k))];
}

/** 把 key 在顺序里上移/下移一位；首尾越界或 key 不在其中时原样返回 */
export function moveSectionKey(order: string[], key: string, dir: -1 | 1): string[] {
  const i = order.indexOf(key);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= order.length) return order;
  const next = [...order];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/** 合并简历区块与模板结构，返回有序区块列表（用户自定义顺序优先） */
export function getOrderedSections(resume: Resume, templateSections: { key: string; title: string }[]) {
  const byKey = new Map(templateSections.map((sec) => [sec.key, sec]));
  return orderSectionKeys(
    templateSections.map((sec) => sec.key),
    resume.sections[SECTION_ORDER_KEY],
  ).map((key) => ({
    key,
    title: byKey.get(key)!.title,
    data: resume.sections[key],
  }));
}

/** 判断区块是否有内容 */
export function sectionHasContent(sectionKey: string, data: unknown): boolean {
  if (!data) return false;
  if (sectionKey === "skills") {
    const s = normalizeSkillsData(data);
    return s.items.length > 0 || s.description.trim().length > 0;
  }
  const config = SECTION_FORM_CONFIGS[sectionKey];
  if (!config) return typeof data === "string" && data.trim().length > 0;
  if (config.mode === "array") return (data as unknown[]).length > 0;
  return Object.values(data as Record<string, unknown>).some((v) => {
    if (typeof v === "string") return v.trim().length > 0;
    return v != null && v !== false;
  });
}

/** 计算简历完成度百分比 */
export function calculateResumeProgress(resume: Resume, requiredKeys: string[]): number {
  if (!requiredKeys.length) return 0;
  const filled = requiredKeys.filter((key) => sectionHasContent(key, resume.sections[key]));
  return Math.round((filled.length / requiredKeys.length) * 100);
}

/** JD-Gap analysis: compare resume skills against JD tech stack */
export function computeGaps(sections: Sections, analysis: JDAnalysis): GapAnalysis {
  const skillItems = normalizeSkillsData(sections.skills).items;
  // Extract skill names from the resume's skills section
  const resumeSkillNames = new Set(
    skillItems.map((s) => s.name.toLowerCase().trim()),
  );

  // Also extract tech mentions from experience descriptions
  const experienceText = (sections.experience || [])
    .map((e) => `${e.company} ${e.position} ${e.description}`.toLowerCase())
    .join(" ");

  const techStack = analysis.tech_stack || [];
  const matched: GapAnalysis["matched_skills"] = [];
  const missing: GapAnalysis["missing_skills"] = [];

  for (const tech of techStack) {
    const techName = tech.name.toLowerCase().trim();

    // Check if the skill exists in the resume's skill list
    // or is mentioned in experience descriptions
    const inSkillList = resumeSkillNames.has(techName);
    const inExperience = !inSkillList && experienceText.includes(techName);

    if (inSkillList) {
      const resumeSkill = skillItems.find(
        (s) => s.name.toLowerCase().trim() === techName,
      );
      matched.push({
        name: tech.name,
        category: tech.category,
        level: resumeSkill?.level || "unknown",
      });
    } else if (inExperience) {
      matched.push({
        name: tech.name,
        category: tech.category,
        level: "mentioned in experience",
      });
    } else {
      missing.push({
        name: tech.name,
        category: tech.category,
        required_level: tech.required_level,
        priority: tech.priority,
      });
    }
  }

  const totalRequired = techStack.length;
  const matchCount = matched.length;
  const matchPercentage = totalRequired > 0 ? Math.round((matchCount / totalRequired) * 100) : 0;

  const suggestions: string[] = [];
  if (matchPercentage >= 80) {
    suggestions.push("你的技能与职位要求高度匹配，可以突出简历中的相关经验。");
  } else if (matchPercentage >= 50) {
    suggestions.push("你的技能基本覆盖职位要求，建议补充缺失的几项技术。");
  } else {
    suggestions.push("与该职位存在较大技能差距，建议优先学习缺失的关键技术。");
  }
  if (missing.length > 0) {
    suggestions.push(
      `建议重点学习：${missing.slice(0, 3).map((m) => m.name).join("、")}${missing.length > 3 ? "等" : ""}`,
    );
  }

  return { matched_skills: matched, missing_skills: missing, total_required: totalRequired, match_count: matchCount, match_percentage: matchPercentage, suggestions };
}

/** 检测 sections 是否为旧格式 (Record<string, string>) */
function isLegacyFormat(sections: unknown): boolean {
  if (!sections || typeof sections !== "object") return false;
  const vals = Object.values(sections as Record<string, unknown>);
  return vals.length > 0 && vals.every((v) => typeof v === "string");
}

/** 将旧格式 sections 转换为新结构化格式 */
function migrateLegacySections(sections: Record<string, string>): Sections {
  const result: Sections = {};
  for (const [key, val] of Object.entries(sections)) {
    if (!val?.trim()) continue;
    switch (key) {
      case "header": {
        const lines = val.split("\n").filter(Boolean);
        result.header = {
          name: lines[0] || "",
          email: lines.find((l) => l.includes("@")) || "",
          phone: lines.find((l) => /[\d-]{7,}/.test(l)) || "",
          location: "",
          title: "",
        };
        break;
      }
      case "summary":
        result.summary = { content: val };
        break;
      case "experience":
        result.experience = [
          {
            id: "migrated_1",
            company: val.split("\n")[0] || "",
            position: "",
            start_date: "",
            end_date: "",
            current: false,
            description: val,
          },
        ];
        break;
      case "education":
        result.education = [
          {
            id: "migrated_1",
            school: val.split("\n")[0] || "",
            degree: "",
            major: "",
            start_date: "",
            end_date: "",
          },
        ];
        break;
      case "skills":
        result.skills = {
          items: val
            .split("\n")
            .filter(Boolean)
            .map((name, i) => ({
              id: `migrated_${i + 1}`,
              name: name.trim(),
              level: "intermediate" as const,
            })),
          description: "",
        };
        break;
      default: {
        // projects, certifications, languages — put whole text as first entry description
        const arrayKey = key as keyof Sections;
        if (["projects", "certifications", "languages"].includes(key)) {
          result[arrayKey] = [
            {
              id: "migrated_1",
              name: val.split("\n")[0] || val.slice(0, 30),
              ...(key === "projects"
                ? { role: "", tech_stack: "", description: val, url: "" }
                : key === "certifications"
                  ? { issuer: "", date: "" }
                  : { proficiency: "conversational" as const }),
            },
          ] as never;
        }
        break;
      }
    }
  }
  return result;
}

/** 确保 sections 为新格式，旧数据自动迁移 */
export function ensureSections(resume: Resume): Resume {
  if (isLegacyFormat(resume.sections)) {
    return { ...resume, sections: migrateLegacySections(resume.sections as unknown as Record<string, string>) };
  }
  // skills 旧数据是数组（PDF 导入 / 历史简历），统一归一成 { items, description }
  const rawSkills = resume.sections.skills as unknown;
  const alreadyNormalized =
    !!rawSkills &&
    !Array.isArray(rawSkills) &&
    typeof rawSkills === "object" &&
    Array.isArray((rawSkills as Record<string, unknown>).items) &&
    typeof (rawSkills as Record<string, unknown>).description === "string";
  if (rawSkills !== undefined && !alreadyNormalized) {
    return { ...resume, sections: { ...resume.sections, skills: normalizeSkillsData(rawSkills) } };
  }
  return resume;
}
