import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTruthStore } from "@core/stores/truthStore";
import ElapsedTime from "@web/components/ElapsedTime";

const COMMON_COMPANIES = [
  "字节跳动", "腾讯", "阿里巴巴", "美团", "小红书", "快手", "京东", "网易", "百度", "拼多多",
];

/** 抓取设置 + 进度。任务在服务端跑，离开页面回来还能看到进度（store 里留着 job）。 */
export default function TruthRefresh() {
  const navigate = useNavigate();
  const job = useTruthStore((s) => s.job);
  const jobStarting = useTruthStore((s) => s.jobStarting);
  const jobError = useTruthStore((s) => s.jobError);
  const startCrawl = useTruthStore((s) => s.startCrawl);
  const pollJob = useTruthStore((s) => s.pollJob);
  const cancelCrawl = useTruthStore((s) => s.cancelCrawl);
  const resetJob = useTruthStore((s) => s.resetJob);

  const [company, setCompany] = useState("");
  const [limit, setLimit] = useState(10);
  const [startedAt, setStartedAt] = useState<number | null>(null);

  // 轮询只在 running 时开；任务结束自动停
  useEffect(() => {
    if (!job || job.status !== "running") return;
    const timer = setInterval(() => { void pollJob(job.id); }, 1200);
    return () => clearInterval(timer);
  }, [job?.id, job?.status, pollJob]);

  useEffect(() => {
    if (job?.status === "running" && startedAt == null) setStartedAt(Date.now());
  }, [job?.status, startedAt]);

  const handleStart = async () => {
    const started = await startCrawl({ company: company.trim(), tech: "", limit });
    if (started) setStartedAt(Date.now());
  };

  const stageIndex = !job ? 0 : job.stage === "searching" ? 0 : job.stage === "fetching" ? 1 : job.stage === "generating" ? 2 : 3;
  const percent = job && job.total > 0 ? Math.round((job.processed / job.total) * 100) : 0;

  return (
    <div className="mx-auto max-w-[760px] pb-10">
      <div className="mb-5">
        <div className="text-[11px] text-muted">学习区 / 面试题库 / 抓取</div>
        <h1 className="mt-1.5 text-[22px] font-bold leading-tight text-ink">按公司补题</h1>
        <p className="mt-1 text-[12.5px] text-slate">
          技术题库会在加技能时自动同步；这里只主动补「当前技能库 ∩ 该公司题库」的题，
          AI 讲解生成一次后缓存。
        </p>
      </div>

      {jobError && (
        <div className="mb-4 rounded-md border border-red/20 bg-red-light/50 px-3.5 py-2.5 text-[12.5px] text-red">
          {jobError}
        </div>
      )}

      {!job && (
        <section className="rounded-lg border border-hairline px-5 py-5">
          <div className="flex items-center gap-2">
            <h2 className="text-[14px] font-semibold text-ink">抓取设置</h2>
            <span className="rounded bg-blue-light px-1.5 text-[11px] leading-[18px] text-blue">低频操作</span>
          </div>
          <p className="mt-1 text-[12.5px] leading-[1.65] text-slate">
            选一个公司，抓当前技能库里和它相关的题。已经入库的题会自动跳过。
          </p>

          <div className="mt-4">
            <label htmlFor="truth-company" className="mb-1 block text-[11px] text-muted">公司（必填）</label>
            <input
              id="truth-company"
              list="truth-company-options"
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              className="w-full rounded-md border border-hairline bg-canvas px-2.5 py-[7px] text-[13px] text-ink outline-none focus:border-blue focus:ring-2 focus:ring-blue-light"
            />
            <datalist id="truth-company-options">
              {COMMON_COMPANIES.map((name) => <option key={name} value={name} />)}
            </datalist>
          </div>

          <div className="mt-3.5">
            <span className="mb-1 block text-[11px] text-muted">题数</span>
            <span className="mb-1 block text-[11px] text-muted">题数</span>
            <div className="inline-flex h-8 items-center rounded-md border border-hairline">
              <button
                aria-label="减少"
                onClick={() => setLimit((v) => Math.max(1, v - 1))}
                className="h-7 w-7 text-[15px] leading-none text-slate hover:text-ink"
              >
                −
              </button>
              <span className="min-w-[30px] text-center text-[13px] tabular-nums text-ink">{limit}</span>
              <button
                aria-label="增加"
                onClick={() => setLimit((v) => Math.min(30, v + 1))}
                className="h-7 w-7 text-[15px] leading-none text-slate hover:text-ink"
              >
                +
              </button>
            </div>
          </div>

          <p className="mt-4 text-[12px] leading-[1.65] text-muted">
            面试鸭接口本身很快（几十毫秒到 1 秒），时间主要花在 AI 生成答案：每 4 题合成一次
            调用（约 10–15 秒），最多 4 批同时跑 —— 10 题约 20 秒，30 题约 40 秒。只读公开题目，
            不登录面试鸭账号。
          </p>

          <button
            onClick={handleStart}
            disabled={jobStarting || !company.trim()}
            className="mt-4 rounded-md bg-blue px-4 py-2 text-[12.5px] font-semibold text-white hover:bg-blue/90 disabled:opacity-60"
          >
            {jobStarting ? "正在启动…" : "开始抓取"}
          </button>
        </section>
      )}

      {job && job.status === "running" && (
        <section className="rounded-lg border border-hairline px-5 py-5">
          <div className="flex items-center gap-2">
            <span className="h-[13px] w-[13px] animate-spin rounded-full border-2 border-hairline border-t-blue" aria-hidden="true" />
            <h2 className="text-[14px] font-semibold text-ink">正在抓取</h2>
            <span className="ml-auto text-[11px] tabular-nums text-muted">
              <ElapsedTime startedAt={startedAt} />
            </span>
          </div>
          <p className="mt-1 text-[12.5px] text-slate">
            {company || "未选公司"} · 当前技能库 · {job.total || limit} 题
          </p>

          <ul className="mt-3 space-y-1">
            <Step done={stageIndex > 0} active={stageIndex === 0} label="挑题库和题目" value={job.total ? `${job.total} 题待处理` : ""} />
            <Step done={stageIndex > 1} active={stageIndex === 1} label="抓面试鸭节选" value={job.total ? `${job.processed} / ${job.total}` : ""} />
            <Step done={stageIndex > 2} active={stageIndex === 2} label="AI 生成总结与要点" value={job.ai_calls ? `${job.ai_calls} 题 · ${(job.ai_ms / 1000).toFixed(1)} 秒` : ""} />
            <Step done={stageIndex > 3} active={stageIndex === 3} label="入库" value={`已入库 ${job.questions} 题`} />
          </ul>

          <div className="mt-3.5 h-1 overflow-hidden rounded-full bg-hairline">
            <div
              className={`h-full rounded-full bg-blue transition-all ${job.total === 0 ? "w-1/3 animate-pulse" : ""}`}
              style={job.total === 0 ? undefined : { width: `${percent}%` }}
            />
          </div>
          <p className="mt-3 text-[12px] leading-[1.65] text-muted">
            可以切到别的页面，回来还能看到进度；已抓到的部分不会因为取消而丢失。
          </p>
          <div className="mt-3">
            <button
              onClick={cancelCrawl}
              className="rounded-md bg-surface px-3 py-1.5 text-[12.5px] text-charcoal hover:bg-[#efefed]"
            >
              取消抓取
            </button>
          </div>
        </section>
      )}

      {job && job.status !== "running" && (
        <section className={`rounded-lg border px-5 py-5 ${job.status === "error" ? "border-red/20" : "border-hairline"}`}>
          <h2 className={`text-[14px] font-semibold ${job.status === "error" ? "text-red" : "text-ink"}`}>
            {job.status === "done" ? "抓取完成" : job.status === "cancelled" ? "已取消" : "抓取失败"}
          </h2>
          <p className="mt-1.5 text-[12.5px] leading-[1.65] text-slate">
            {job.message || (job.status === "done" ? `新入库 ${job.questions} 题` : "没有拿到可用的题目。")}
          </p>
          {job.status !== "error" && (
            <p className="mt-1 text-[11px] text-muted">
              新入库 {job.questions} 题 · 处理 {job.processed} 题
              {job.failed > 0 ? ` · ${job.failed} 题失败` : ""}
              {job.ai_calls > 0 && (
                <> · AI 生成 {job.ai_calls} 题，共 {(job.ai_ms / 1000).toFixed(1)} 秒（平均{" "}
                {(job.ai_ms / job.ai_calls / 1000).toFixed(1)} 秒/题）</>
              )}
            </p>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              onClick={() => navigate("/quiz")}
              className="rounded-md bg-blue px-3.5 py-1.5 text-[12.5px] font-semibold text-white hover:bg-blue/90"
            >
              返回题库
            </button>
            <button
              onClick={resetJob}
              className="rounded-md bg-surface px-3.5 py-1.5 text-[12.5px] text-charcoal hover:bg-[#efefed]"
            >
              {job.status === "error" ? "重试" : "再抓一批"}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}

function Step({ done, active, label, value }: { done: boolean; active: boolean; label: string; value: string }) {
  return (
    <li className={`flex items-center gap-2 py-[5px] text-[12.5px] ${active ? "font-medium text-ink" : done ? "text-charcoal" : "text-muted"}`}>
      <span
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${
          active ? "animate-pulse bg-blue" : done ? "bg-green" : "bg-[#e2e8f0]"
        }`}
      />
      <span>{label}</span>
      <span className="ml-auto text-[11px] font-normal tabular-nums text-muted">{value}</span>
    </li>
  );
}
