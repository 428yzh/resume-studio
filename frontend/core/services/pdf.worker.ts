/**
 * PDF 渲染 worker（#38）：CJK 字体解析 + 排版 + 字体子集化一次要 4-8 秒，
 * 放在主线程会把页面冻住。主线程只发数据，拿回 Blob 再下载。
 */
import type { ComponentProps } from "react";
import { createElement } from "react";
import { pdf, Font } from "@react-pdf/renderer";
import ResumePDF from "@web/components/ResumePDF";
import QuizPDF from "@web/components/QuizPDF";
import type { ResumeTemplate } from "@core/models/template";
import type { Question, QuizAnswer } from "@core/models/quiz";

// Font.register 只在渲染侧注册一次；主线程不再拉字体
Font.register({
  family: "NotoSansSC",
  fonts: [
    { src: "/fonts/NotoSansSC-Regular.woff", fontWeight: 400 },
    { src: "/fonts/NotoSansSC-Bold.woff", fontWeight: 700 },
  ],
});

export type PdfJob =
  | {
      kind: "resume";
      resume: {
        id: number;
        title: string;
        template_id: number;
        sections: Record<string, unknown>;
        target_company: string;
        target_position: string;
        created_at: string;
        updated_at: string;
      };
      template: ResumeTemplate;
      sections: ComponentProps<typeof ResumePDF>["sections"];
    }
  | ({ kind: "questions" } & ComponentProps<typeof QuizPDF>);

export interface PdfReply {
  id: number;
  blob?: Blob;
  error?: string;
}

const ctx = self as unknown as Worker;

ctx.onmessage = async (e: MessageEvent<{ id: number; job: PdfJob }>) => {
  const { id, job } = e.data;
  try {
    const element =
      job.kind === "resume"
        ? createElement(ResumePDF, { resume: job.resume, template: job.template, sections: job.sections })
        : createElement(QuizPDF, {
            title: job.title,
            subtitle: job.subtitle,
            questions: job.questions,
            answers: job.answers,
            showAnswers: job.showAnswers,
          });
    const blob = await pdf(element as Parameters<typeof pdf>[0]).toBlob();
    ctx.postMessage({ id, blob } satisfies PdfReply);
  } catch (err) {
    ctx.postMessage({ id, error: err instanceof Error ? err.message : String(err) } satisfies PdfReply);
  }
};
