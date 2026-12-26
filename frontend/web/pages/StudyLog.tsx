import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import LoadingDots from "@web/components/LoadingDots";
import {
  fetchStudyCalendar, fetchStudyDay, todayLocal,
  type StudyBucketItem, type StudyDay, type StudyDayStat,
} from "@core/services/studyLog";

/* 学习记录：GitHub 式日历 + 当天板块时长。
   数据来自后端 study_bucket：前端按板块会话计时，服务端按 (用户, 日, bucket) 累加。 */

/** bucket key 前缀 → 板块名 */
const SCOPE_LABELS: Record<string, string> = {
  unit: "单元学习",
  skill: "技能",
  skills: "技能库",
  feynman: "费曼学习",
  quiz: "面试题库",
  resume: "简历",
  jd: "JD 分析",
};

const CELL = "h-[11px] w-[11px] rounded-[2px]";

function colorOf(seconds: number): string {
  const min = seconds / 60;
  if (min <= 0) return "bg-[#f1f0ee]";
  if (min < 15) return "bg-[#dff3ea]";
  if (min < 45) return "bg-[#a7dfc6]";
  if (min < 90) return "bg-[#4fb98a]";
  return "bg-green";
}

function fmtDay(iso: string): string {
  const [, m, d] = iso.split("-");
  return `${Number(m)} 月 ${Number(d)} 日`;
}

function fmtMinutes(seconds: number): string {
  const min = Math.round(seconds / 60);
  if (min < 60) return `${min} 分钟`;
  const h = Math.floor(min / 60);
  const rest = min % 60;
  return rest ? `${h} 小时 ${rest} 分钟` : `${h} 小时`;
}

/** 最近 365 天按周分列（周一起始），第一周前面用空位对齐 */
function buildWeeks(): (Date | null)[][] {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const start = new Date(today);
  start.setDate(today.getDate() - 364);

  const cells: (Date | null)[] = Array.from({ length: (start.getDay() + 6) % 7 }, () => null);
  for (let i = 0; i < 365; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    cells.push(d);
  }
  const weeks: (Date | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

export default function StudyLog() {
  const [stats, setStats] = useState<Record<string, StudyDayStat>>({});
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState(todayLocal());
  const [day, setDay] = useState<StudyDay | null>(null);
  const [dayLoading, setDayLoading] = useState(false);

  const weeks = useMemo(buildWeeks, []);
  /** 轮询回来的数据和上一次一样就不 setState —— 不触发无意义的重渲染 */
  const statsSig = useRef("");
  const daySig = useRef("");

  const loadCalendar = useCallback(() => {
    if (document.visibilityState !== "visible") return Promise.resolve();
    return fetchStudyCalendar(365)
      .then((res) => {
        const sig = JSON.stringify(res.days);
        if (sig === statsSig.current) return;
        statsSig.current = sig;
        setStats(Object.fromEntries(res.days.map((d) => [d.day, d])));
      })
      .catch(() => {});
  }, []);

  // 停留在本页时每 30 秒刷一次，切回来也刷 —— 否则后台在计时，数字却一直不动
  useEffect(() => {
    void loadCalendar().finally(() => setLoading(false));
    const id = window.setInterval(() => void loadCalendar(), 30_000);
    const onVisible = () => { if (document.visibilityState === "visible") void loadCalendar(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [loadCalendar]);

  useEffect(() => {
    let alive = true;
    daySig.current = "";
    const load = () => {
      if (document.visibilityState !== "visible") return Promise.resolve();
      return fetchStudyDay(selected)
        .then((d) => {
          if (!alive) return;
          const sig = JSON.stringify(d);
          if (sig === daySig.current) return;
          daySig.current = sig;
          setDay(d);
        })
        .catch(() => {
          if (!alive) return;
          const empty: StudyDay = { day: selected, seconds: 0, buckets: [] };
          const sig = JSON.stringify(empty);
          if (sig !== daySig.current) {
            daySig.current = sig;
            setDay(empty);
          }
        });
    };
    setDayLoading(true);
    void load().finally(() => { if (alive) setDayLoading(false); });
    const id = window.setInterval(load, 30_000);
    const onVisible = () => { if (document.visibilityState === "visible") void load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      alive = false;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [selected]);

  const values = Object.values(stats);
  const studiedDays = values.filter((d) => d.seconds > 0).length;
  const totalHours = (values.reduce((sum, d) => sum + d.seconds, 0) / 3600).toFixed(1);
  const todayStat = stats[todayLocal()];

  const groups = useMemo(() => {
    const map = new Map<string, { label: string; seconds: number; rows: StudyBucketItem[] }>();
    for (const bucket of day?.buckets ?? []) {
      const scope = bucket.key.split(":")[0];
      const group = map.get(scope) ?? {
        label: SCOPE_LABELS[scope] ?? scope, seconds: 0, rows: [],
      };
      group.seconds += bucket.seconds;
      group.rows.push(bucket);
      map.set(scope, group);
    }
    return [...map.entries()];
  }, [day]);

  return (
    <div className="animate-fade-in">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-semibold leading-[1.15] tracking-[-.01em] text-ink">学习记录</h1>
          <p className="mt-1.5 text-[13px] text-slate">
            按工作区板块记录时长：单元学习 / 技能库 / 费曼 / 面试题 / 简历 / JD。
          </p>
        </div>
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-[13px] text-slate">
          <span>今天 <b className="font-semibold tabular-nums text-ink">{fmtMinutes(todayStat?.seconds ?? 0)}</b></span>
          <span>近一年 <b className="font-semibold tabular-nums text-ink">{totalHours}</b> 小时</span>
          <span>学了 <b className="font-semibold tabular-nums text-ink">{studiedDays}</b> 天</span>
        </div>
      </div>

      <section className="mt-6 rounded-xl border border-hairline bg-canvas p-5">
        {loading ? (
          <div className="py-10 text-center"><LoadingDots /></div>
        ) : (
          <>
            <div className="flex gap-[3px] overflow-x-auto pb-1">
              {weeks.map((week, wi) => (
                <div key={wi} className="flex shrink-0 flex-col gap-[3px]">
                  {week.map((d, di) => {
                    if (!d) return <span key={di} className={CELL} />;
                    const iso = todayLocal(d);
                    const stat = stats[iso];
                    const label = `${fmtDay(iso)} · ${fmtMinutes(stat?.seconds ?? 0)}`;
                    return (
                      <button
                        key={di}
                        title={label}
                        aria-label={label}
                        onClick={() => setSelected(iso)}
                        className={`${CELL} ${colorOf(stat?.seconds ?? 0)} ${
                          selected === iso ? "ring-2 ring-blue ring-offset-1" : "hover:ring-1 hover:ring-[#c9c8c4]"
                        }`}
                      />
                    );
                  })}
                </div>
              ))}
            </div>
            <div className="mt-3 flex items-center justify-end gap-1.5 text-[11.5px] text-muted">
              <span>少</span>
              {[0, 600, 1800, 3600, 7200].map((s) => (
                <span key={s} className={`${CELL} ${colorOf(s)}`} />
              ))}
              <span>多</span>
            </div>
          </>
        )}
      </section>

      <section className="mt-5 rounded-xl border border-hairline bg-canvas p-5">
        <div className="flex items-baseline justify-between">
          <h2 className="text-[15px] font-semibold text-ink">{fmtDay(selected)}</h2>
          <span className="text-[12.5px] text-slate">{fmtMinutes(day?.seconds ?? 0)}</span>
        </div>

        {dayLoading ? (
          <div className="py-8 text-center"><LoadingDots /></div>
        ) : groups.length === 0 ? (
          <p className="mt-4 text-[13px] text-muted">这天没有学习记录。</p>
        ) : (
          <div className="mt-4 space-y-5">
            {groups.map(([scope, group]) => (
              <div key={scope}>
                <div className="flex items-baseline justify-between">
                  <span className="text-[13px] font-semibold text-ink">{group.label}</span>
                  <span className="text-[12px] text-slate tabular-nums">{fmtMinutes(group.seconds)}</span>
                </div>
                <ul className="mt-2 space-y-1.5">
                  {group.rows.map((bucket) => (
                    <li key={bucket.key} className="flex items-baseline justify-between gap-4 text-[13px] text-charcoal">
                      <span className="flex min-w-0 items-baseline gap-2">
                        <span className="mt-[5px] h-1.5 w-1.5 shrink-0 rounded-full bg-[#c9c8c4]" />
                        <span className="truncate">{bucket.label}</span>
                      </span>
                      <span className="shrink-0 tabular-nums text-slate">{fmtMinutes(bucket.seconds)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
