/**
 * PDF 文本预换行（#71）。
 *
 * react-pdf 4 的换行器只认 ASCII 空格：一段没有空格的中文会被当成一个「超长单词」，
 * 整段画成一行冲出页面右边被裁掉；长 URL 还会被自动加连字符。预览（浏览器）没这个问题。
 * 这里按 NotoSansSC 的真实字宽把文本先切成视觉行，PDF 里一行一个 <Text>，保证不越界。
 *
 * 字宽数据来自 public/fonts/NotoSansSC-{Regular,Bold}.woff 的 hmtx（单位 1/1000 em）。
 * 换字体必须同步这张表 —— 与本文件同一份来源。
 */
import type { MdRun } from "@core/services/markdown";

/** A4 宽 595.28pt，页面左右各留 48pt */
export const PDF_TEXT_WIDTH = 595.28 - 48 * 2;

const ASCII_REG = [
  224, 323, 474, 555, 555, 921, 680, 278, 338, 338, 467, 555, 278, 347, 278, 392,
  555, 555, 555, 555, 555, 555, 555, 555, 555, 555, 278, 278, 555, 555, 555, 474,
  946, 608, 657, 638, 688, 589, 552, 689, 728, 293, 535, 646, 543, 812, 723, 742,
  633, 742, 635, 596, 599, 721, 575, 878, 573, 531, 603, 338, 392, 338, 555, 559,
  606, 563, 618, 510, 620, 554, 325, 564, 607, 275, 275, 552, 284, 926, 610, 606,
  620, 620, 388, 468, 377, 607, 521, 802, 498, 521, 475, 338, 270, 338, 555,
];

const ASCII_BOLD = [
  227, 370, 574, 590, 590, 963, 740, 325, 378, 378, 507, 590, 325, 370, 325, 387,
  590, 590, 590, 590, 590, 590, 590, 590, 590, 590, 325, 325, 590, 590, 590, 514,
  1007, 641, 681, 656, 714, 615, 585, 717, 757, 330, 568, 686, 578, 853, 749, 770,
  667, 770, 682, 624, 625, 748, 619, 915, 627, 580, 613, 378, 387, 378, 590, 567,
  626, 591, 644, 527, 644, 581, 372, 597, 640, 304, 306, 604, 315, 964, 641, 626,
  644, 644, 437, 495, 421, 637, 576, 863, 562, 574, 511, 378, 296, 378, 590,
];

/** 行首禁则：这些标点不能出现在新行开头 */
const NO_LINE_START = "，。、；：！？）】》」』”’%";
/** 行尾禁则：这些标点不能留在一行末尾 */
const NO_LINE_END = "（【《「『“‘";

/** 单字符宽度（pt）；CJK / 全角 / 通用标点按 1em（宁可估宽，不能估窄） */
export function charWidth(ch: string, fontSize: number, bold: boolean): number {
  const cp = ch.codePointAt(0) ?? 0;
  if (cp >= 0x20 && cp <= 0x7e) return ((bold ? ASCII_BOLD : ASCII_REG)[cp - 0x20] / 1000) * fontSize;
  if (cp < 0x2000) return fontSize * 0.6;
  return fontSize;
}

/** 可断行的全角字符：按码位判断（拉丁 'm' 字宽也有 0.93em，不能按宽度判断） */
const isWide = (ch: string) => (ch.codePointAt(0) ?? 0) >= 0x2000;

interface Unit {
  text: string;
  bold: boolean;
  width: number;
}

function toUnits(runs: MdRun[], fontSize: number): Unit[] {
  const units: Unit[] = [];
  for (const run of runs) {
    const bold = !!run.bold;
    let word = "";
    const flush = () => {
      if (word) {
        units.push({ text: word, bold, width: [...word].reduce((s, ch) => s + charWidth(ch, fontSize, bold), 0) });
        word = "";
      }
    };
    for (const ch of run.text) {
      if (ch === " ") {
        flush();
        units.push({ text: ch, bold, width: charWidth(ch, fontSize, bold) });
      } else if (isWide(ch)) {
        flush();
        units.push({ text: ch, bold, width: charWidth(ch, fontSize, bold) });
      } else {
        word += ch;
      }
    }
    flush();
  }
  return units;
}

/** 把一段文本按 maxWidth 切成视觉行；返回每行的 runs（相邻同样式已合并） */
export function wrapRuns(runs: MdRun[], fontSize: number, maxWidth = PDF_TEXT_WIDTH - 2): MdRun[][] {
  const units = toUnits(runs, fontSize);
  const lines: Unit[][] = [];
  let line: Unit[] = [];
  let width = 0;

  const flushLine = () => {
    while (line.length && line[line.length - 1].text === " ") {
      width -= line[line.length - 1].width;
      line.pop();
    }
    if (line.length) lines.push(line);
    line = [];
    width = 0;
  };

  for (const unit of units) {
    if (!line.length && unit.text === " ") continue;
    if (width + unit.width <= maxWidth) {
      line.push(unit);
      width += unit.width;
      continue;
    }
    if (line.length) {
      // 断行前处理中文标点禁则：不能以收尾标点开头，也不能以开括号 / 开引号结尾
      const carry: Unit[] = [];
      if (NO_LINE_START.includes(unit.text[0] ?? "") && line.length > 1) carry.unshift(line.pop()!);
      while (line.length > 1 && NO_LINE_END.includes(line[line.length - 1].text)) carry.unshift(line.pop()!);
      for (const u of carry) width -= u.width;
      flushLine();
      for (const u of carry) {
        line.push(u);
        width += u.width;
      }
    }
    if (unit.text === " ") continue;
    if (unit.width > maxWidth) {
      // 单个单词就超过一行：按字符硬切（URL 之类），不要交给 react-pdf 加连字符
      for (const ch of unit.text) {
        const w = charWidth(ch, fontSize, unit.bold);
        if (line.length && width + w > maxWidth) flushLine();
        line.push({ text: ch, bold: unit.bold, width: w });
        width += w;
      }
      continue;
    }
    line.push(unit);
    width += unit.width;
  }
  flushLine();

  // 合并每行相邻同样式的单元
  return lines.map((unitsOfLine) => {
    const out: MdRun[] = [];
    for (const u of unitsOfLine) {
      const prev = out[out.length - 1];
      if (prev && !!prev.bold === u.bold) prev.text += u.text;
      else out.push({ text: u.text, ...(u.bold ? { bold: true } : {}) });
    }
    return out;
  });
}
