import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkCjkFriendly from "remark-cjk-friendly";

/**
 * 聊天气泡里的 markdown 渲染（问一问 / 费曼 / 模拟面试共用）。
 * AI 流式回复是 markdown（加粗/列表/代码块），直接按纯文本渲染会露出星号。
 * 样式针对气泡：段间不空大行（mb-1 + last:mb-0），列表/代码块紧凑。
 */
export default function MarkdownContent({ content }: { content: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkCjkFriendly]}
      components={{
        p: ({ children }) => <p className="text-sm text-ink mb-1 last:mb-0 leading-relaxed">{children}</p>,
        strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
        ul: ({ children }) => <ul className="list-disc pl-4 mb-1 space-y-0.5">{children}</ul>,
        ol: ({ children }) => <ol className="list-decimal pl-4 mb-1 space-y-0.5">{children}</ol>,
        li: ({ children }) => <li className="text-sm text-ink leading-relaxed">{children}</li>,
        code: ({ children }) => <code className="bg-surface px-1.5 py-0.5 rounded text-xs font-mono">{children}</code>,
        pre: ({ children }) => <pre className="bg-surface rounded-lg p-3 my-2 overflow-x-auto text-xs font-mono">{children}</pre>,
        h1: ({ children }) => <h1 className="text-base font-bold mb-1">{children}</h1>,
        h2: ({ children }) => <h2 className="text-sm font-bold mb-1">{children}</h2>,
        h3: ({ children }) => <h3 className="text-sm font-semibold mb-0.5">{children}</h3>,
        // 表格：气泡窄，包一层横向滚动，别把气泡撑破
        table: ({ children }) => (
          <div className="my-2 max-w-full overflow-x-auto">
            <table className="border-collapse text-[13px]">{children}</table>
          </div>
        ),
        thead: ({ children }) => <thead className="bg-surface">{children}</thead>,
        th: ({ children }) => (
          <th className="border border-hairline px-2.5 py-1.5 text-left font-semibold text-ink">{children}</th>
        ),
        td: ({ children }) => (
          <td className="border border-hairline px-2.5 py-1.5 align-top text-ink">{children}</td>
        ),
        br: () => <br />,
        // 链接一律新窗口打开，别把正在看的讲解/对话顶掉
        a: ({ href, children }) => <a href={href} target="_blank" rel="noreferrer" className="text-blue hover:underline">{children}</a>,
      }}
    >
      {content}
    </ReactMarkdown>
  );
}
