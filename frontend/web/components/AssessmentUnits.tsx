import type { UnitScore } from "@core/models/quiz";
import { tierOf } from "@core/models/skill";
import { TIER_CLS } from "@web/components/tierStyles";

/** 初测结果：每个图谱顶层单元的得分。未测 = 虚线（不是 0 分）。 */
export default function AssessmentUnits({ units, score, correctCount, totalQuestions }: {
  units: UnitScore[];
  score: number;
  correctCount: number;
  totalQuestions: number;
}) {
  if (!units.length) return null;

  return (
    <div className="bg-canvas rounded-xl border border-hairline p-5 mb-6">
      <div className="flex items-baseline justify-between mb-3">
        <h3 className="text-sm font-semibold text-ink">单元分</h3>
        <span className="text-xs text-muted">
          本场答对率 {score}% · 正确 {correctCount}/{totalQuestions} 题
        </span>
      </div>
      <div className="space-y-2">
        {units.map((u) => {
          const cls = TIER_CLS[tierOf(u.score)];
          return (
            <div key={u.id} className={`flex items-center justify-between rounded-lg border px-3 py-2 ${cls.chip}`}>
              <span className={`text-sm ${cls.name}`}>{u.title}</span>
              <span className="flex items-center gap-3 text-xs">
                <span className="text-muted">{u.answered}/{u.question_count} 题</span>
                <span className={`font-semibold tabular-nums ${cls.pill}`}>
                  {u.score === null ? "未测" : u.score}
                </span>
              </span>
            </div>
          );
        })}
      </div>
      <p className="text-[11px] text-muted mt-3 leading-relaxed">
        单元分只统计本场 {totalQuestions} 题（每单元抽样 2-3 题）。工作台/技能卡会累计全部历史答题证据，分数可能与此处不同。
      </p>
    </div>
  );
}
