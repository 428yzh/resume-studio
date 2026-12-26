import { describe, it, expect } from "vitest";

import { wrapRuns, charWidth, PDF_TEXT_WIDTH } from "../core/services/pdfText";

const textOf = (lines: { text: string }[][]) => lines.map((l) => l.map((r) => r.text).join(""));

describe("TC-PDFTEXT: PDF 中文预换行（react-pdf 不会在无空格文本里断行）", () => {
  it("纯中文长段落按字宽切成多行，每行不超过内容宽度", () => {
    const para = "负责企业级低代码搭建平台的前端架构设计与核心模块开发，平台服务于集团内部三十余条业务线。".repeat(4);
    const lines = wrapRuns([{ text: para }], 10);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) {
      const width = [...line.map((r) => r.text).join("")].reduce((s, ch) => s + charWidth(ch, 10, false), 0);
      expect(width).toBeLessThanOrEqual(PDF_TEXT_WIDTH - 2 + 0.01);
    }
    expect(textOf(lines).join("")).toBe(para);
  });

  it("英文按单词换行，不把单词拆开", () => {
    const text = "React TypeScript Vite Tailwind Zustand FastAPI PostgreSQL asyncpg uvicorn pytest Playwright Vitest Chromium Axios Zustand Router";
    const lines = textOf(wrapRuns([{ text }], 10));
    expect(lines.length).toBeGreaterThan(1);
    for (const word of text.split(" ")) {
      expect(lines.some((l) => l.split(" ").includes(word))).toBe(true);
    }
  });

  it("超长 URL 按字符切断，不会被 react-pdf 加连字符", () => {
    const url = "https://example.com/" + "very/long/path/".repeat(8);
    const lines = textOf(wrapRuns([{ text: url }], 9));
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join("")).toBe(url);
    expect(lines.some((l) => l.endsWith("-"))).toBe(false);
  });

  it("下一行不以收尾标点开头（中文行首禁则）", () => {
    const text = "这个功能点需要重点说明，并且在简历里写清楚量化结果。" + "这里再补充一段足够长的中文内容让换行落在标点附近，测试行首禁则是否生效。".repeat(2);
    const lines = textOf(wrapRuns([{ text }], 10));
    for (const line of lines.slice(1)) {
      expect("，。、；：！？）】》」』”’%").not.toContain(line[0]);
    }
  });

  it("加粗片段换行后仍保留 bold 标记", () => {
    const runs = [{ text: "普通文字" }, { text: "加粗关键词", bold: true }, { text: "之后的普通文字".repeat(30) }];
    const lines = wrapRuns(runs, 10);
    const flat = lines.flat();
    expect(flat.some((r) => r.bold && r.text.includes("加粗"))).toBe(true);
    expect(flat.map((r) => r.text).join("")).toBe(runs.map((r) => r.text).join(""));
  });
});
