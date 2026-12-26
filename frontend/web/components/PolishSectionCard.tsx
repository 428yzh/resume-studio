import { useEffect, useMemo, useRef, useState } from "react";
import { notifyIfUnauthorized } from "@core/api/client";
import { charCount, cleanPolishResult, diffSegments } from "@core/services/polish";
import type { PolishTarget } from "@core/services/polish";

interface Props {
  target: PolishTarget;
  /** 简历里的经历 / 项目摘要：个人摘要润色时作为事实依据传过去 */
  resumeContext: string;
  targetPosition: string;
  targetCompany: string;
  jdAnalysisId: number | null;
  onApply: (target: PolishTarget, text: string) => void;
}

type Status = "idle" | "streaming" | "done" | "error";

/** 单块流式润色：原文 → 流式预览 → 左右对照（右栏标新措辞）→ 应用 / 撤销 */
export default function PolishSectionCard({
  target, resumeContext, targetPosition, targetCompany, jdAnalysisId, onApply,
}: Props) {
  const [status, setStatus] = useState<Status>("idle");
  const [result, setResult] = useState("");
  const [error, setError] = useState("");
  const [original, setOriginal] = useState("");
  const [applied, setApplied] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const cleaned = useMemo(() => cleanPolishResult(result), [result]);
  const segments = useMemo(
    () => (original && cleaned ? diffSegments(original, cleaned) : []),
    [original, cleaned],
  );

  const handlePolish = async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setStatus("streaming");
    setResult("");
    setError("");
    setOriginal(target.content);
    setApplied(false);

    try {
      const resp = await fetch("/api/ai/polish/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          section_key: target.sectionKey,
          content: target.content,
          item_context: target.sectionKey === "summary" ? resumeContext : target.context,
          target_position: targetPosition,
          target_company: targetCompany,
          jd_analysis_id: jdAnalysisId,
        }),
        signal: controller.signal,
      });
      notifyIfUnauthorized(resp);
      if (!resp.ok) throw new Error((await resp.text()) || `HTTP ${resp.status}`);

      const reader = resp.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let full = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";
        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          let parsed: { content?: string; error?: string };
          try {
            parsed = JSON.parse(line.slice(6));
          } catch {
            continue; // 半行 / 非 JSON 心跳，跳过
          }
          if (parsed.error) throw new Error(parsed.error);
          if (parsed.content) {
            full += parsed.content;
            setResult(full);
          }
        }
      }

      if (!full.trim()) throw new Error("AI 返回内容为空，请重试");
      setStatus("done");
    } catch (e) {
      if ((e as Error).name === "AbortError") {
        setStatus("idle");
        return;
      }
      setError((e as Error).message || "润色失败，请重试");
      setStatus("error");
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  };

  const handleApply = () => {
    onApply(target, cleaned);
    setApplied(true);
  };

  const handleUndo = () => {
    onApply(target, original);
    setApplied(false);
    setStatus("idle");
    setResult("");
  };

  return (
    <div className="bg-canvas rounded-xl border border-hairline p-5 transition-all duration-200 hover:border-blue/20">
      <div className="flex items-start justify-between gap-3 mb-3">
        <div className="min-w-0">
          <h3 className="font-semibold text-sm text-ink truncate">{target.title}</h3>
          {target.context && <p className="text-xs text-muted mt-0.5 truncate">{target.context}</p>}
        </div>
        {status === "streaming" ? (
          <button
            onClick={() => abortRef.current?.abort()}
            className="shrink-0 text-xs text-slate border border-hairline rounded-full px-3 py-1 hover:bg-surface"
          >
            取消
          </button>
        ) : (
          <button
            onClick={handlePolish}
            className="shrink-0 bg-blue text-white rounded-full px-4 py-1.5 text-xs font-semibold hover:bg-blue/90 active:scale-95 transition-all"
          >
            {status === "done" || status === "error" ? "重新润色" : "润色这一段"}
          </button>
        )}
      </div>

      {status === "idle" && (
        <p className="text-sm text-slate whitespace-pre-wrap line-clamp-3">{target.content}</p>
      )}

      {status === "streaming" && (
        <div className="text-sm text-charcoal whitespace-pre-wrap bg-blue-light/30 rounded-lg p-3 border border-blue/20">
          {result || "正在生成..."}
          <span className="inline-block w-0.5 h-4 bg-blue ml-0.5 animate-pulse" />
        </div>
      )}

      {status === "error" && (
        <p className="text-sm text-red bg-red/5 border border-red/20 rounded-lg p-3">{error}</p>
      )}

      {status === "done" && (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="rounded-lg border border-hairline bg-surface p-3">
              <div className="flex items-baseline justify-between text-[11px] text-muted mb-1.5">
                <span>原文</span>
                <span>{charCount(original)} 字</span>
              </div>
              <p className="text-sm text-slate whitespace-pre-wrap">{original}</p>
            </div>
            <div className="rounded-lg border border-hairline p-3">
              <div className="flex items-baseline justify-between text-[11px] text-muted mb-1.5">
                <span>AI 修改 · <span className="text-green">绿底为新写的措辞</span></span>
                <span>{charCount(cleaned)} 字</span>
              </div>
              <p className="text-sm text-ink whitespace-pre-wrap">
                {segments.map((seg, i) =>
                  seg.changed ? (
                    <mark key={i} className="bg-green-light text-green rounded-sm px-0.5">{seg.text}</mark>
                  ) : (
                    <span key={i}>{seg.text}</span>
                  ),
                )}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 mt-3">
            {applied ? (
              <>
                <span className="text-xs text-green">已应用，保存后生效</span>
                <button onClick={handleUndo} className="text-xs text-slate hover:text-ink underline">
                  撤销
                </button>
              </>
            ) : (
              <button
                onClick={handleApply}
                className="bg-blue text-white rounded-full px-4 py-1.5 text-xs font-semibold hover:bg-blue/90 active:scale-95 transition-all"
              >
                应用到简历
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
