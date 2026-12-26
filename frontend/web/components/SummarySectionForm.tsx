import { useEffect, useRef, useState } from "react";
import { notifyIfUnauthorized } from "@core/api/client";
import { singleFlight } from "@core/api/singleFlight";
import { cleanPolishResult } from "@core/services/polish";
import type { SummaryData } from "@core/models/section";
import SectionForm from "@web/components/SectionForm";
import AIErrorBox from "@web/components/AIErrorBox";

interface Props {
  data: SummaryData;
  onChange: (data: SummaryData) => void;
  /** 简历里的经历 / 项目摘要，作为生成摘要的事实依据 */
  resumeContext: string;
  targetPosition: string;
  targetCompany: string;
  jdAnalysisId: number | null;
}

function normalizeSummary(raw: unknown): SummaryData {
  if (raw && typeof raw === "object" && typeof (raw as Record<string, unknown>).content === "string") {
    return raw as SummaryData;
  }
  return { content: "" };
}

/** 个人摘要区块：正文走通用表单，下面挂「根据经历 / 项目生成摘要」 */
export default function SummarySectionForm({
  data: rawData, onChange, resumeContext, targetPosition, targetCompany, jdAnalysisId,
}: Props) {
  const data = normalizeSummary(rawData);
  const dataRef = useRef(data);
  dataRef.current = data;

  const [streaming, setStreaming] = useState(false);
  const [streamed, setStreamed] = useState("");
  const [error, setError] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const canGenerate = data.content.trim().length > 0 || resumeContext.trim().length > 0;

  const handleGenerate = () => {
    if (!canGenerate) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setError("");
    setStreamed("");
    setStreaming(true);

    singleFlight("ai:polish:summary", async () => {
      try {
        const resp = await fetch("/api/ai/polish/stream", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            section_key: "summary",
            content: dataRef.current.content.trim(),
            item_context: resumeContext,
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
              setStreamed(full);
            }
          }
        }

        const cleaned = cleanPolishResult(full);
        if (!cleaned) throw new Error("AI 返回内容为空，请重试");
        onChange({ ...dataRef.current, content: cleaned });
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
        setError((e as Error).message || "AI 生成失败，请重试");
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
        setStreaming(false);
        setStreamed("");
      }
    });
  };

  return (
    <div className="space-y-3">
      <SectionForm sectionKey="summary" data={data} onChange={(d) => onChange(normalizeSummary(d))} />

      <div>
        <div className="flex items-center justify-between mb-1">
          <span className="text-xs text-muted">AI 根据简历里的经历 / 项目生成摘要</span>
          {streaming ? (
            <button
              type="button"
              onClick={() => abortRef.current?.abort()}
              className="text-xs text-slate border border-hairline rounded-full px-3 py-1 hover:bg-surface"
            >
              取消
            </button>
          ) : (
            <button
              type="button"
              onClick={handleGenerate}
              disabled={!canGenerate}
              className="text-xs bg-blue text-white rounded-full px-3.5 py-1 font-semibold hover:bg-blue/90 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            >
              {data.content.trim() ? "重新生成摘要" : "AI 生成摘要"}
            </button>
          )}
        </div>
        {streaming && (
          <div className="mt-2 text-sm text-charcoal whitespace-pre-wrap bg-blue-light/30 rounded-lg p-3 border border-blue/20">
            {streamed || "正在生成..."}
            <span className="inline-block w-0.5 h-4 bg-blue ml-0.5 animate-pulse" />
          </div>
        )}
        {error && !streaming && (
          <div className="mt-2">
            <AIErrorBox message={error} onRetry={handleGenerate} retryLabel="重新生成" loading={streaming} />
          </div>
        )}
      </div>
    </div>
  );
}
