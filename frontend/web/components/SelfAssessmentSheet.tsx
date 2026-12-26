import { useEffect, useMemo, useState } from "react";
import { X } from "@phosphor-icons/react";
import type { GraphNode, KnowledgeGraph } from "@core/models/skill";

/** 熟悉度自测抽屉（2026-11-12 方案 A）：按主题分组，一行一个子点 + 三态胶囊。
 *  不离开技能库；三态与图谱叶片同色同义（没接触 / 听过 / 能讲清）。 */

const LEVELS = [
  { value: 0, label: "没接触", on: "on-none" },
  { value: 1, label: "听过", on: "on-heard" },
  { value: 2, label: "能讲清", on: "on-self" },
] as const;

const ON_CLS: Record<number, string> = {
  0: "border-dashed border-[#c4c4c4] bg-canvas text-muted",
  1: "border-[#f7cb8b] bg-[#fef7ec] text-[#92400e]",
  2: "border-[#8ce0b5] bg-[#eefaf3] text-[#166534]",
};

export default function SelfAssessmentSheet({
  skillName, graph, onSave, onClose,
}: {
  skillName: string;
  graph: KnowledgeGraph;
  onSave: (ratings: Record<string, number>) => Promise<void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Record<string, number>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  // 打开时用已有的自评打底；没评过的保持「没选中」，保存后才落库
  useEffect(() => {
    setDraft({ ...(graph.self_assessment ?? {}) });
    setError("");
  }, [graph]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const groups = useMemo(
    () => graph.nodes.map((topic: GraphNode) => ({ topic, kids: topic.children ?? [] })),
    [graph],
  );
  const total = groups.reduce((n, g) => n + g.kids.length, 0);
  const done = Object.keys(draft).length;
  const mastered = Object.values(draft).filter((v) => v === 2).length;

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      await onSave(draft);
      onClose();
    } catch (e) {
      setError((e as Error).message || "保存失败，请重试");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-ink/20" onClick={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="熟悉度自测"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-[360px] flex-col border-l border-hairline bg-canvas"
      >
        <div className="border-b border-hairline px-4 py-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-[13.5px] font-semibold text-ink">
                熟悉度自测 · {skillName}
              </div>
              <div className="mt-1 text-[11px] text-muted">
                已自测 <b className="text-ink tabular-nums">{done}</b> / {total} · 已掌握{" "}
                <b className="text-ink tabular-nums">{mastered}</b>
              </div>
            </div>
            <button
              onClick={onClose}
              title="关闭（Esc）"
              className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-muted hover:bg-surface hover:text-ink"
            >
              <X size={15} />
            </button>
          </div>
          <div className="mt-2 h-1 overflow-hidden rounded-full bg-[#eee]">
            <i
              className="block h-full rounded-full bg-blue transition-[width] duration-200"
              style={{ width: `${total ? Math.round((done / total) * 100) : 0}%` }}
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto py-2">
          {groups.map(({ topic, kids }, gi) => (
            <section key={topic.id} className="py-1">
              <div className="px-4 pb-1 pt-2 text-[11px] font-semibold text-slate">
                {gi + 1}. {topic.title}
              </div>
              {kids.length === 0 && (
                <p className="px-4 py-1 text-[11.5px] text-muted">这一块没有子点</p>
              )}
              {kids.map((kid) => (
                <div key={kid.id} className="flex items-center gap-2 px-4 py-[5px]">
                  <span className="min-w-0 flex-1 truncate text-[12px] text-charcoal" title={kid.title}>
                    {kid.title}
                  </span>
                  <span className="flex shrink-0 gap-[3px]">
                    {LEVELS.map((lv) => {
                      const active = draft[kid.id] === lv.value;
                      return (
                        <button
                          key={lv.value}
                          onClick={() => setDraft((d) => ({ ...d, [kid.id]: lv.value }))}
                          className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-[10.5px] transition-colors ${
                            active ? ON_CLS[lv.value] : "border-hairline bg-canvas text-slate hover:text-ink"
                          }`}
                        >
                          {lv.label}
                        </button>
                      );
                    })}
                  </span>
                </div>
              ))}
            </section>
          ))}
        </div>

        <div className="border-t border-hairline px-4 py-3">
          {error && <p className="mb-2 text-[11.5px] text-red">{error}</p>}
          <div className="flex items-center gap-2">
            <button
              onClick={() => void save()}
              disabled={saving}
              className="rounded-full bg-blue px-4 py-1.5 text-[12.5px] font-semibold text-white hover:bg-blue/90 disabled:opacity-40"
            >
              {saving ? "保存中…" : "保存"}
            </button>
            <button
              onClick={onClose}
              className="rounded-full border border-hairline bg-canvas px-4 py-1.5 text-[12.5px] text-ink hover:bg-surface"
            >
              取消
            </button>
            <span className="ml-auto text-[10.5px] text-muted">费曼讲到会自动覆盖</span>
          </div>
        </div>
      </aside>
    </div>
  );
}
