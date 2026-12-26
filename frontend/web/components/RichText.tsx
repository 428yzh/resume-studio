import { parseMarkdownBlocks } from "@core/services/markdown";

/** 描述类字段的 Markdown 渲染：一条一行，支持 - 列表、1. 列表、**加粗**、# 标题 */
export default function RichText({ text, className = "" }: { text: string; className?: string }) {
  return (
    <div className={`space-y-0.5 ${className}`}>
      {parseMarkdownBlocks(text).map((b, i) => {
        const body = b.runs.map((r, j) =>
          r.bold ? <strong key={j} className="font-semibold">{r.text}</strong> : <span key={j}>{r.text}</span>,
        );
        if (b.kind === "bullet") {
          return (
            <div key={i} className="flex gap-1.5">
              <span className="text-muted shrink-0">•</span>
              <span>{body}</span>
            </div>
          );
        }
        if (b.kind === "ordered") {
          return (
            <div key={i} className="flex gap-1.5">
              <span className="text-muted shrink-0 tabular-nums">{b.order}.</span>
              <span>{body}</span>
            </div>
          );
        }
        if (b.kind === "heading") return <p key={i} className="font-semibold text-ink">{body}</p>;
        return <p key={i}>{body}</p>;
      })}
    </div>
  );
}
