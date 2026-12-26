import type { Sections } from "@core/models/section";

export type PolishSectionKey = "summary" | "experience" | "project";

export interface PolishTarget {
  /** 写回时定位用：summary / experience:{index} / project:{index}。
   *  用下标不用条目 id —— 导入的旧数据可能没有 id */
  id: string;
  sectionKey: PolishSectionKey;
  title: string;
  context: string;
  content: string;
}

/** 把简历里的经历 / 项目压成一段摘要，给摘要 / 技能描述生成当事实依据（纯函数） */
export function buildResumeContext(sections: Sections): string {
  const lines: string[] = [];
  const clip = (text: string, max: number) => {
    const s = (text || "").replace(/\s+/g, " ").trim();
    return s.length > max ? s.slice(0, max) + "…" : s;
  };
  for (const item of sections.experience || []) {
    const head = [item.company, item.position].filter(Boolean).join(" · ");
    const desc = clip(item.description || "", 160);
    if (head || desc) lines.push(`经历：${head || "未写公司 / 职位"}${desc ? `；${desc}` : ""}`);
  }
  for (const item of sections.projects || []) {
    const head = [
      item.name,
      item.role,
      item.tech_stack ? `技术栈：${item.tech_stack}` : "",
    ].filter(Boolean).join(" · ");
    const desc = clip(item.description || "", 160);
    if (head || desc) lines.push(`项目：${head || "未写项目名"}${desc ? `；${desc}` : ""}`);
  }
  const out: string[] = [];
  let total = 0;
  for (const line of lines) {
    const add = line.length + (out.length ? 1 : 0);
    if (total + add > 1600) break;
    out.push(line);
    total += add;
  }
  return out.join("\n");
}

/** 只取能润色的三块：摘要、每段经历、每个项目；空的 description 不进卡片 */
export function buildPolishTargets(sections: Sections): PolishTarget[] {
  const targets: PolishTarget[] = [];

  const summary = sections.summary;
  if (summary?.content?.trim()) {
    targets.push({
      id: "summary",
      sectionKey: "summary",
      title: "个人摘要",
      context: "",
      content: summary.content,
    });
  }

  (sections.experience || []).forEach((item, index) => {
    if (!item.description?.trim()) return;
    const time = item.start_date || item.end_date
      ? `${item.start_date || "?"} ~ ${item.current ? "至今" : item.end_date || "?"}`
      : "";
    targets.push({
      id: `experience:${index}`,
      sectionKey: "experience",
      title: `工作经历 · ${item.company || "未命名公司"}${item.position ? ` · ${item.position}` : ""}`,
      context: [
        `公司：${item.company || "未填写"}`,
        item.position && `职位：${item.position}`,
        time && `时间：${time}`,
      ].filter(Boolean).join("；"),
      content: item.description,
    });
  });

  (sections.projects || []).forEach((item, index) => {
    if (!item.description?.trim()) return;
    targets.push({
      id: `project:${index}`,
      sectionKey: "project",
      title: `项目 · ${item.name || "未命名项目"}`,
      context: [
        `项目：${item.name || "未填写"}`,
        item.role && `角色：${item.role}`,
        item.tech_stack && `技术栈：${item.tech_stack}`,
      ].filter(Boolean).join("；"),
      content: item.description,
    });
  });

  return targets;
}

/** 把润色结果写回对应区块；找不到条目时原样返回 */
export function applyPolishTarget(sections: Sections, target: PolishTarget, text: string): Sections {
  if (target.sectionKey === "summary") {
    return { ...sections, summary: { content: text } };
  }

  const index = Number(target.id.slice(target.id.indexOf(":") + 1));
  const listKey = target.sectionKey === "experience" ? "experience" : "projects";
  const list = (sections[listKey] || []).map((item, i) =>
    i === index ? { ...item, description: text } : item
  );
  return { ...sections, [listKey]: list };
}

/** 模型偶尔会带 markdown 列表符号；应用前统一清掉 */
export function cleanPolishResult(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:[-•*]|\d+[.、)])\s*/, "").trimEnd())
    .filter((line) => line.trim())
    .join("\n")
    .trim();
}

/** 字数：不算空白，中英文都按字符数 */
export function charCount(text: string): number {
  return [...text.replace(/\s/g, "")].length;
}

export interface Segment {
  text: string;
  changed: boolean;
}

/** 按「拉丁词 / 单个字符 / 空白」切词：中文按字对齐，英文按词对齐 */
function tokenize(text: string): string[] {
  return text.match(/[A-Za-z0-9][A-Za-z0-9_+.#/-]*|\s+|[\s\S]/g) || [];
}

function pushSegment(out: Segment[], text: string, changed: boolean) {
  const last = out[out.length - 1];
  if (last && last.changed === changed) last.text += text;
  else out.push({ text, changed });
}

/**
 * 右栏「新写了什么」：token 级 LCS，只返回 after 的切分，不改 before。
 * 连续的改动合成一段，首尾空白不吞进标记。
 */
export function diffSegments(before: string, after: string): Segment[] {
  const a = tokenize(before);
  const b = tokenize(after);
  // ponytail: O(n*m) 矩阵；简历单块通常几十到几百字，超过 1M 格直接不标（不卡页面）
  if (a.length * b.length > 1_000_000) return [{ text: after, changed: false }];

  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j]
        ? dp[i + 1][j + 1] + 1
        : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const changed = new Array<boolean>(m).fill(false);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i++;
    } else {
      changed[j++] = true;
    }
  }
  while (j < m) changed[j++] = true;

  const out: Segment[] = [];
  b.forEach((token, idx) => {
    if (!changed[idx]) return pushSegment(out, token, false);
    const [, lead, core, trail] = token.match(/^(\s*)([\s\S]*?)(\s*)$/)!;
    if (lead) pushSegment(out, lead, false);
    if (core) pushSegment(out, core, true);
    if (trail) pushSegment(out, trail, false);
  });
  return out;
}
