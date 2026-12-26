import { useEffect, useRef, useState } from "react";
import { notifyIfUnauthorized } from "@core/api/client";
import { singleFlight } from "@core/api/singleFlight";
import { cleanPolishResult } from "@core/services/polish";
import { LEVEL_LABELS, SECTION_FORM_CONFIGS, normalizeSkillsData } from "@core/models/section";
import type { SkillsData } from "@core/models/section";
import { ArrayForm } from "@web/components/SectionForm";
import AIErrorBox from "@web/components/AIErrorBox";

interface Props {
  data: SkillsData;
  onChange: (data: SkillsData) => void;
  /** 简历里的经历 / 项目摘要，作为生成技能描述的事实依据 */
  resumeContext: string;
  targetPosition: string;
  targetCompany: string;
  jdAnalysisId: number | null;
}

/** 专业技能区块：条目（技能名 + 熟练度）走通用表单，下面挂 AI 生成的文字描述 */
export default function SkillsSectionForm({
  data: rawData, onChange, resumeContext, targetPosition, targetCompany, jdAnalysisId,
}: Props) {
  const data = normalizeSkillsData(rawData);
  const dataRef = useRef(data);
  dataRef.current = data;

  const [streaming, setStreaming] = useState(false);
  const [streamed, setStreamed] = useState("");
  const [error, setError] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const namedItems = data.items.filter((it) => it?.name?.trim());
  const canGenerate = namedItems.length > 0;

  const buildContent = () =>
    namedItems
      .map((it) => {
        const level = it.level ? LEVEL_LABELS[it.level] || it.level : "";
        return level ? `${it.name.trim()}：${level}` : it.name.trim();
      })
      .join("\n");

  const handleGenerate = () => {
    if (!canGenerate) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setError("");
    setStreamed("");
    setStreaming(true);

    singleFlight("ai:polish:skills", async () => {
      try {
        const resp = await fetch("/api/ai/polish/stream", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            section_key: "skills",
            content: buildContent(),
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
        onChange({ ...dataRef.current, description: cleaned });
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
      <ArrayForm
        fields={SECTION_FORM_CONFIGS.skills.fields}
        data={data.items as unknown as Record<string, unknown>[]}
        onChange={(items) => onChange({ ...data, items: items as unknown as SkillsData["items"] })}
      />

      <div>
        <div className="flex items-center justify-between mb-1">
          <label className="block text-xs text-muted">技能描述（AI 生成，可手动修改）</label>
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
              {data.description.trim() ? "重新生成描述" : "AI 生成描述"}
            </button>
          )}
        </div>
        <textarea
          value={data.description}
          onChange={(e) => onChange({ ...data, description: e.target.value })}
          rows={5}
          placeholder={canGenerate ? "留空时简历里显示上面的技能标签；点「AI 生成描述」把技能清单改写成几条文字描述" : "先填写至少一个技能，再用 AI 生成描述"}
          className="w-full border border-hairline rounded-lg px-3 py-2 text-sm outline-none focus:border-blue transition-colors bg-canvas resize-y min-h-[88px]"
        />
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
