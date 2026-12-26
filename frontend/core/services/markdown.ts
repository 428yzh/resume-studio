/**
 * 简历描述里的轻量 Markdown 解析（预览 / PDF / Word 共用同一份）。
 * 只认简历里真正会用到的四种：无序列表、有序列表、标题、**加粗**；不引新依赖。
 * 一条原文行 = 一个块 —— 行内换行不合并，导出时一行一段。
 */
export interface MdRun {
  text: string;
  bold?: boolean;
}

export type MdBlock =
  | { kind: "paragraph" | "bullet" | "heading"; runs: MdRun[] }
  | { kind: "ordered"; order: number; runs: MdRun[] };

function parseInline(line: string): MdRun[] {
  const runs: MdRun[] = [];
  const re = /\*\*([^*]+)\*\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    if (m.index > last) runs.push({ text: line.slice(last, m.index) });
    runs.push({ text: m[1], bold: true });
    last = re.lastIndex;
  }
  if (last < line.length) runs.push({ text: line.slice(last) });
  return runs.length ? runs : [{ text: "" }];
}

export function parseMarkdownBlocks(text: string): MdBlock[] {
  const blocks: MdBlock[] = [];
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    const bullet = /^[-*•+]\s+(.*)$/.exec(line);
    const ordered = /^(\d+)[.)]\s+(.*)$/.exec(line);
    if (heading) blocks.push({ kind: "heading", runs: parseInline(heading[1]) });
    else if (bullet) blocks.push({ kind: "bullet", runs: parseInline(bullet[1]) });
    else if (ordered) blocks.push({ kind: "ordered", order: Number(ordered[1]), runs: parseInline(ordered[2]) });
    else blocks.push({ kind: "paragraph", runs: parseInline(line) });
  }
  return blocks;
}

/** 导出用的纯文本（去掉标记），Word/PDF 兜底或测试断言用 */
export function markdownToPlain(text: string): string {
  return parseMarkdownBlocks(text)
    .map((b) => {
      const body = b.runs.map((r) => r.text).join("");
      if (b.kind === "bullet") return `• ${body}`;
      if (b.kind === "ordered") return `${b.order}. ${body}`;
      return body;
    })
    .join("\n");
}
