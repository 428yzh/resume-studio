import { useEffect, useState } from "react";
import { useSkillStore, type LearningPlan } from "@core/stores/skillStore";
import { findNodes, treeProgress, unitKeyOf, type KnowledgeGraph, type Skill } from "@core/models/skill";

type Step = LearningPlan["steps"][number];

/** 工作台里的详细学习路径：进度环 / 描述 / 完成勾选 / 单元出题 / 导出。 */
export default function WorkbenchLearningPath({
  skill, graph, plan, openUnit,
}: {
  skill: Skill;
  graph: KnowledgeGraph;
  plan: LearningPlan;
  openUnit: (step: Step) => void;
}) {
  const { fetchProgress, setUnitProgress, error } = useSkillStore();
  const [completed, setCompleted] = useState<Record<number, boolean>>({});

  useEffect(() => {
    let alive = true;
    void fetchProgress(skill.id).then((units) => {
      if (!alive) return;
      const map: Record<number, boolean> = {};
      plan.steps.forEach((s) => { map[s.step] = units.includes(unitKeyOf(s)); });
      setCompleted(map);
    });
    return () => { alive = false; };
  }, [skill.id, plan, fetchProgress]);

  const scoreOf = (step: Step) => {
    if (completed[step.step]) return 100;
    // 单元进度 = 该单元覆盖的那几块里「已掌握」子点的比例（含自评）——
    // 与上方图谱同一口径，不再只认「已出分」的主题（自评完单元环也会动）
    const tops = step.node_ids?.length ? findNodes(graph.nodes, step.node_ids) : [];
    return treeProgress(tops, graph.scores ?? {}, graph.self_assessment ?? {}).pct;
  };

  const toggleComplete = (step: Step) => {
    const next = !completed[step.step];
    setCompleted((prev) => ({ ...prev, [step.step]: next }));
    void setUnitProgress(skill.id, unitKeyOf(step), next).catch(() => {
      // 保存失败保留乐观状态，下次勾选再存
    });
  };

  const exportMarkdown = () => {
    let md = `# 学习计划：${skill.name}\n\n**掌握程度**：${plan.required_level}\n\n---\n\n`;
    plan.steps.forEach((step) => {
      md += `## 步骤 ${step.step}：${step.title}（${step.estimated_hours}h）\n\n`;
      md += `**状态**：${completed[step.step] ? "✅ 已完成" : "⬜ 未完成"}\n\n`;
      md += `### 学习内容\n${step.description}\n\n---\n\n`;
    });
    if (plan.milestones.length) {
      md += `## 学习目标\n\n${plan.milestones.map((m) => `- [ ] ${m}`).join("\n")}\n`;
    }
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `学习计划_${skill.name}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-3">
        <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] text-muted">
          要求程度：{plan.required_level}
        </span>
        <button onClick={exportMarkdown} className="text-[11.5px] font-medium text-blue hover:underline">
          导出 Markdown
        </button>
      </div>

      {error && (
        <p className="mb-3 rounded-md border border-red/20 bg-red/5 px-3 py-2 text-[11.5px] text-red">{error}</p>
      )}

      <div className="space-y-3">
        {plan.steps.map((step) => {
          const score = scoreOf(step);
          const ringColor = score >= 70 ? "#0f7b6c" : score >= 40 ? "#1456f0" : "#9a5b0b";
          const circ = 2 * Math.PI * 11;
          const done = !!completed[step.step];
          return (
            <div
              key={step.step}
              role="button"
              tabIndex={0}
              onClick={() => openUnit(step)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  openUnit(step);
                }
              }}
              aria-label={`打开单元 ${step.step}：${step.title}`}
              className="cursor-pointer rounded-lg border border-hairline bg-canvas p-3.5 transition-colors hover:border-blue/30 hover:bg-surface/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue/30"
            >
              <div className="flex items-start gap-3">
                {/* 进度环只是指示，不做按钮 —— 整张卡都能点 */}
                <div className="relative mt-0.5 shrink-0" aria-hidden>
                  <svg width="30" height="30" className="-rotate-90">
                    <circle cx="15" cy="15" r="11" fill="none" stroke="#e9e9e7" strokeWidth="2.5" />
                    <circle
                      cx="15" cy="15" r="11" fill="none" stroke={ringColor} strokeWidth="2.5"
                      strokeLinecap="round" strokeDasharray={circ}
                      strokeDashoffset={circ * (1 - score / 100)}
                      className="transition-all duration-700 ease-out"
                    />
                  </svg>
                  <span className="absolute inset-0 flex items-center justify-center text-[10px] font-bold" style={{ color: ringColor }}>
                    {step.step}
                  </span>
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex w-full items-baseline gap-2 text-left">
                    <span className="truncate text-[14px] font-semibold text-ink">{step.title}</span>
                    {score > 0 && (
                      <span className="ml-auto shrink-0 text-[11px] font-bold tabular-nums" style={{ color: ringColor }}>
                        {Math.round(score)}%
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-[12px] leading-6 text-slate">{step.description}</p>
                  {!!step.estimated_hours && (
                    <p className="mt-1 text-[10.5px] text-muted">预估 {step.estimated_hours} 小时</p>
                  )}
                </div>
              </div>

              <div className="mt-2.5 flex items-center gap-3 border-t border-hairline/70 pt-2.5">
                <span className="text-[11.5px] font-medium text-blue">开始学习 →</span>
                <button
                  onClick={(e) => {
                    e.stopPropagation(); // 别把「标记完成」当成打开单元
                    toggleComplete(step);
                  }}
                  className={`ml-auto text-[11.5px] font-medium ${done ? "text-green" : "text-slate hover:text-blue"}`}
                >
                  {done ? "✓ 已完成" : "标记完成"}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {plan.milestones.length > 0 && (
        <div className="mt-4">
          <p className="mb-2 text-[11.5px] font-medium text-muted">学习目标</p>
          <ul className="space-y-1">
            {plan.milestones.map((m, i) => (
              <li key={i} className="flex items-start gap-2 text-[12.5px] text-slate">
                <span className="mt-0.5 shrink-0 text-green">✓</span>
                <span>{m}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
