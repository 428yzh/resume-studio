import type { ResumeTemplate } from "@core/models/template";
import type { Question, QuizAnswer } from "@core/models/quiz";
import type { PdfJob } from "./pdf.worker";

/**
 * PDF 在 worker 里渲染（pdf.worker.ts）：CJK 字体解析 + 排版 + 子集化要 4-8 秒，
 * 放主线程会把页面冻住。主线程只发数据、收回 Blob。
 */
let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (b: Blob) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL("./pdf.worker.ts", import.meta.url), { type: "module" });
  w.onmessage = (e: MessageEvent<{ id: number; blob?: Blob; error?: string }>) => {
    const entry = pending.get(e.data.id);
    if (!entry) return;
    pending.delete(e.data.id);
    if (e.data.blob) entry.resolve(e.data.blob);
    else entry.reject(new Error(e.data.error || "PDF 生成失败"));
  };
  w.onerror = (e) => {
    pending.forEach((entry) => entry.reject(new Error(e.message || "PDF 渲染失败，请重试")));
    pending.clear();
    w.terminate();
    worker = null; // 下次重新建一个
  };
  worker = w;
  return w;
}

function renderPdf(job: PdfJob): Promise<Blob> {
  const w = getWorker();
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w.postMessage({ id, job });
  });
}

async function download(job: PdfJob, filename: string) {
  const blob = await renderPdf(job);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

/** 使用 @react-pdf/renderer 生成并下载 PDF */
export async function exportToPDF(
  resume: {
    id: number;
    title: string;
    template_id: number;
    sections: Record<string, unknown>;
    target_company: string;
    target_position: string;
    created_at: string;
    updated_at: string;
  },
  template: ResumeTemplate,
  sections: { key: string; title: string; data: unknown }[],
) {
  await download(
    { kind: "resume", resume, template, sections },
    `${resume.title || "简历"}.pdf`,
  );
}

/**
 * 导出题目 PDF，三种形态：
 * - 都不传 → 空白卷（考前练习/考试）
 * - `showAnswers: true` → 只出正确答案（技能复习）
 * - `answers` → 含作答回顾（题目 + 用户答案 + 判定 + 正确答案 + AI 反馈）
 */
export async function exportQuestionsToPDF(options: {
  title: string;
  subtitle?: string;
  questions: Question[];
  answers?: QuizAnswer[];
  showAnswers?: boolean;
}) {
  const suffix = options.showAnswers || options.answers?.length ? "（含答案）" : "（空白卷）";
  await download({ kind: "questions", ...options }, `${options.title}${suffix}.pdf`);
}
