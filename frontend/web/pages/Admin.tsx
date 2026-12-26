import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { api } from "@core/api/client";
import { ArrowClockwise, Broadcast, Coins, Cpu, Ticket, Users } from "@phosphor-icons/react";

interface Aggregate {
  calls: number;
  tokens: number;
  errors: number;
  empties: number;
  injection_hits: number;
  avg_ms: number;
  p95_ms: number;
}

interface FeatureRow {
  feature: string;
  calls: number;
  tokens: number;
  errors: number;
  avg_ms: number;
}

interface Overview {
  generated_at: string;
  ai_enabled: boolean;
  model: string;
  prompt_version: string;
  audit: { today: Aggregate; week: Aggregate; by_feature: FeatureRow[] };
  gate: {
    inflight: number; waiting: number; circuit_open: boolean; circuit_open_for_s: number;
    rate_limited: number; consecutive_failures: number; last_error: string;
    max_concurrency: number; user_max_concurrency: number;
  };
  tasks: { pending: number; max_pending: number; sync_concurrency: number };
  users: { total: number; trial: number; vip: number; verified: number };
  usage_events_today: Record<string, number>;
  cdk: { codes: number; redemptions: number };
  truth: { posts: number; questions: number; answered: number };
  skills: number;
}

interface AuditEntry {
  ts: string;
  feature: string;
  status: string;
  total_tokens: number;
  duration_ms: number;
  injection: number;
  response?: string;
}

interface CdkRow {
  id: number;
  code: string;
  max_uses: number;
  used_count: number;
  expires_at: string | null;
  note: string;
  created_at: string | null;
}

const nf = new Intl.NumberFormat("zh-CN");

function StatCard({ icon, label, value, hint }: {
  icon: ReactNode; label: string; value: string; hint?: string;
}) {
  return (
    <div className="rounded-xl border border-hairline bg-canvas p-5">
      <div className="flex items-center gap-2 text-xs text-slate">
        <span className="text-muted">{icon}</span>
        {label}
      </div>
      <div className="mt-2 text-2xl font-semibold tabular-nums text-ink">{value}</div>
      {hint && <div className="mt-1 text-[11px] text-muted">{hint}</div>}
    </div>
  );
}

export default function Admin() {
  const [data, setData] = useState<Overview | null>(null);
  const [audit, setAudit] = useState<AuditEntry[]>([]);
  const [codes, setCodes] = useState<CdkRow[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [count, setCount] = useState(5);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<string[]>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [overview, entries, cdk] = await Promise.all([
        api.get<Overview>("/api/admin/overview"),
        api.get<AuditEntry[]>("/api/admin/audit?limit=20"),
        api.get<CdkRow[]>("/api/admin/cdk?limit=10"),
      ]);
      setData(overview);
      setAudit(entries);
      setCodes(cdk);
    } catch (e) {
      setError(e instanceof Error ? e.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const createCdk = async () => {
    setCreating(true);
    setCreated([]);
    try {
      const resp = await api.post<{ created: number; codes: string[] }>("/api/admin/cdk", {
        count, max_uses: 1,
      });
      setCreated(resp.codes);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "生成失败");
    } finally {
      setCreating(false);
    }
  };

  if (error) {
    return (
      <div className="mx-auto max-w-3xl py-16 text-center">
        <p className="text-lg font-semibold text-ink">没有权限访问</p>
        <p className="mt-2 text-sm text-slate">{error}</p>
      </div>
    );
  }

  if (loading && !data) {
    return <div className="py-16 text-center text-sm text-muted">正在加载...</div>;
  }
  if (!data) return null;

  const today = data.audit.today;
  const week = data.audit.week;
  const errorRate = today.calls ? today.errors / today.calls : 0;

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-10">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-ink">管理后台</h1>
          <p className="mt-1 text-xs text-muted">
            {data.model} · 提示词 {data.prompt_version} · AI 开关
            {data.ai_enabled ? "开" : "关"} · {data.generated_at}
          </p>
        </div>
        <button
          onClick={load}
          className="inline-flex items-center gap-1.5 rounded-full border border-hairline px-4 py-1.5 text-xs text-charcoal hover:bg-surface"
        >
          <ArrowClockwise size={14} /> 刷新
        </button>
      </header>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard icon={<Broadcast size={15} />} label="今日 AI 调用" value={nf.format(today.calls)}
          hint={`本周 ${nf.format(week.calls)} 次 · ${nf.format(week.tokens)} tokens`} />
        <StatCard icon={<Coins size={15} />} label="今日 tokens" value={nf.format(today.tokens)}
          hint={`平均 ${today.avg_ms}ms · p95 ${today.p95_ms}ms`} />
        <StatCard icon={<Cpu size={15} />} label="错误率" value={`${(errorRate * 100).toFixed(1)}%`}
          hint={`空输出 ${today.empties} · 注入标记 ${today.injection_hits}`} />
        <StatCard icon={<Users size={15} />} label="用户"
          value={nf.format(data.users.total)}
          hint={`体验 ${data.users.trial} · VIP ${data.users.vip} · 已验证 ${data.users.verified}`} />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-xl border border-hairline bg-canvas p-5">
          <h2 className="text-sm font-semibold text-ink">AI 闸门</h2>
          <dl className="mt-3 space-y-1.5 text-xs text-slate">
            <div className="flex justify-between"><dt>运行中</dt><dd className="tabular-nums text-ink">{data.gate.inflight} / {data.gate.max_concurrency}</dd></div>
            <div className="flex justify-between"><dt>排队</dt><dd className="tabular-nums text-ink">{data.gate.waiting}</dd></div>
            <div className="flex justify-between"><dt>单用户上限</dt><dd className="tabular-nums text-ink">{data.gate.user_max_concurrency}</dd></div>
            <div className="flex justify-between"><dt>429 次数</dt><dd className="tabular-nums text-ink">{data.gate.rate_limited}</dd></div>
            <div className="flex justify-between">
              <dt>熔断</dt>
              <dd className={data.gate.circuit_open ? "text-amber" : "text-ink"}>
                {data.gate.circuit_open ? `已打开 ${data.gate.circuit_open_for_s}s` : "关闭"}
              </dd>
            </div>
          </dl>
          {data.gate.last_error && (
            <p className="mt-3 truncate text-[11px] text-muted" title={data.gate.last_error}>
              最近错误：{data.gate.last_error}
            </p>
          )}
        </div>

        <div className="rounded-xl border border-hairline bg-canvas p-5">
          <h2 className="text-sm font-semibold text-ink">题库任务</h2>
          <dl className="mt-3 space-y-1.5 text-xs text-slate">
            <div className="flex justify-between"><dt>补题排队</dt><dd className="tabular-nums text-ink">{data.tasks.pending} / {data.tasks.max_pending}</dd></div>
            <div className="flex justify-between"><dt>同步并发</dt><dd className="tabular-nums text-ink">{data.tasks.sync_concurrency}</dd></div>
            <div className="flex justify-between"><dt>题库</dt><dd className="tabular-nums text-ink">{nf.format(data.truth.posts)}</dd></div>
            <div className="flex justify-between"><dt>题目</dt><dd className="tabular-nums text-ink">{nf.format(data.truth.questions)}</dd></div>
            <div className="flex justify-between"><dt>已生成答案</dt><dd className="tabular-nums text-ink">{nf.format(data.truth.answered)}</dd></div>
          </dl>
        </div>

        <div className="rounded-xl border border-hairline bg-canvas p-5">
          <h2 className="text-sm font-semibold text-ink">额度与兑换</h2>
          <dl className="mt-3 space-y-1.5 text-xs text-slate">
            <div className="flex justify-between"><dt>技能</dt><dd className="tabular-nums text-ink">{nf.format(data.skills)}</dd></div>
            <div className="flex justify-between"><dt>CDK 码</dt><dd className="tabular-nums text-ink">{data.cdk.codes}</dd></div>
            <div className="flex justify-between"><dt>已兑换</dt><dd className="tabular-nums text-ink">{data.cdk.redemptions}</dd></div>
            {Object.entries(data.usage_events_today).map(([kind, value]) => (
              <div key={kind} className="flex justify-between">
                <dt>今日 {kind}</dt><dd className="tabular-nums text-ink">{value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>

      <section className="overflow-hidden rounded-xl border border-hairline bg-canvas">
        <h2 className="border-b border-hairline px-5 py-3 text-sm font-semibold text-ink">本周功能消耗</h2>
        <table className="w-full text-left text-xs">
          <thead className="bg-surface text-muted">
            <tr>
              <th className="px-5 py-2 font-medium">功能</th>
              <th className="px-3 py-2 text-right font-medium">调用</th>
              <th className="px-3 py-2 text-right font-medium">tokens</th>
              <th className="px-3 py-2 text-right font-medium">错误</th>
              <th className="px-5 py-2 text-right font-medium">平均耗时</th>
            </tr>
          </thead>
          <tbody>
            {data.audit.by_feature.map((row) => (
              <tr key={row.feature} className="border-t border-hairline">
                <td className="px-5 py-2 font-mono text-[11px] text-charcoal">{row.feature}</td>
                <td className="px-3 py-2 text-right tabular-nums text-ink">{row.calls}</td>
                <td className="px-3 py-2 text-right tabular-nums text-slate">{nf.format(row.tokens)}</td>
                <td className={`px-3 py-2 text-right tabular-nums ${row.errors ? "text-amber" : "text-slate"}`}>{row.errors}</td>
                <td className="px-5 py-2 text-right tabular-nums text-slate">{row.avg_ms}ms</td>
              </tr>
            ))}
            {data.audit.by_feature.length === 0 && (
              <tr><td colSpan={5} className="px-5 py-8 text-center text-muted">本周还没有 AI 调用记录。</td></tr>
            )}
          </tbody>
        </table>
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="overflow-hidden rounded-xl border border-hairline bg-canvas">
          <h2 className="border-b border-hairline px-5 py-3 text-sm font-semibold text-ink">最近调用</h2>
          <ul className="divide-y divide-hairline text-xs">
            {audit.map((entry, i) => (
              <li key={`${entry.ts}-${i}`} className="flex items-start gap-3 px-5 py-2.5">
                <span className={`mt-0.5 h-1.5 w-1.5 shrink-0 rounded-full ${
                  entry.status === "error" ? "bg-amber" : entry.status === "empty" ? "bg-muted" : "bg-green"
                }`} />
                <div className="min-w-0 flex-1">
                  <div className="flex justify-between gap-3">
                    <span className="truncate font-mono text-[11px] text-charcoal">{entry.feature}</span>
                    <span className="shrink-0 text-[11px] text-muted">{entry.ts}</span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-muted">
                    {entry.total_tokens} tokens · {entry.duration_ms}ms
                    {entry.injection ? " · 注入标记" : ""}
                    {entry.response ? ` · ${entry.response.slice(0, 60)}` : ""}
                  </div>
                </div>
              </li>
            ))}
            {audit.length === 0 && <li className="px-5 py-8 text-center text-muted">还没有调用记录。</li>}
          </ul>
        </section>

        <section className="overflow-hidden rounded-xl border border-hairline bg-canvas">
          <div className="flex items-center justify-between border-b border-hairline px-5 py-3">
            <h2 className="text-sm font-semibold text-ink">VIP 兑换码</h2>
            <div className="flex items-center gap-2">
              <input
                type="number" min={1} max={200} value={count}
                onChange={(e) => setCount(Math.max(1, Math.min(200, Number(e.target.value) || 1)))}
                className="w-16 rounded-lg border border-hairline px-2 py-1 text-xs tabular-nums"
              />
              <button
                onClick={createCdk} disabled={creating}
                className="inline-flex items-center gap-1 rounded-full bg-blue px-3 py-1 text-xs font-semibold text-white disabled:opacity-50"
              >
                <Ticket size={12} /> {creating ? "生成中" : "生成"}
              </button>
            </div>
          </div>
          {created.length > 0 && (
            <div className="border-b border-hairline bg-blue-light/40 px-5 py-3">
              <p className="text-[11px] text-slate">新生成（只展示这一次，记下来）：</p>
              <div className="mt-1 flex flex-wrap gap-1.5">
                {created.map((code) => (
                  <code key={code} className="rounded bg-canvas px-1.5 py-0.5 text-[11px] text-ink">{code}</code>
                ))}
              </div>
            </div>
          )}
          <ul className="divide-y divide-hairline text-xs">
            {codes.map((code) => (
              <li key={code.id} className="flex items-center justify-between gap-3 px-5 py-2">
                <span className="font-mono text-[11px] text-charcoal">{code.code}</span>
                <span className="shrink-0 text-[11px] text-muted">
                  {code.used_count}/{code.max_uses}
                  {code.expires_at ? ` · ${code.expires_at.slice(0, 10)} 到期` : ""}
                  {code.note ? ` · ${code.note}` : ""}
                </span>
              </li>
            ))}
            {codes.length === 0 && <li className="px-5 py-8 text-center text-muted">还没有兑换码。</li>}
          </ul>
        </section>
      </div>
    </div>
  );
}
