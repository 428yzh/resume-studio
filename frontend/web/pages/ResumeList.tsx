import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { FileText } from "@phosphor-icons/react";
import { useResumeStore } from "@core/stores/resumeStore";
import { useAuthStore } from "@core/stores/authStore";
import { DEMO_RESUME, DEMO_TEMPLATES } from "@core/demo/demoContent";
import { calculateResumeProgress } from "@core/services/resumeService";
import ConfirmDialog from "@web/components/ConfirmDialog";
import LoadingDots from "@web/components/LoadingDots";
import JobRecommend from "@web/components/JobRecommend";
import AnimatedNumber from "@web/components/AnimatedNumber";
import { useEntrance, entrance } from "@web/hooks/useEntrance";
import { useLoginPrompt } from "@web/hooks/useLoginPrompt";
import { notifyIfUnauthorized } from "@core/api/client";

function getRequiredKeys(): string[] {
  return ["header", "summary", "experience", "education", "skills"];
}

/** 行内日期：设计稿是 10-26 这种短格式（不是 2026/10/26） */
function fmtDay(iso: string): string {
  const d = new Date(iso);
  return `${d.getMonth() + 1}-${d.getDate()}`;
}

export default function ResumeList() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const { promptLogin, loginDialog } = useLoginPrompt();
  const { resumes, templates, loading, fetchResumes, fetchTemplates, createResume, deleteResume } = useResumeStore();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [newDialogOpen, setNewDialogOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<number | null>(null);
  const { mounted } = useEntrance();

  useEffect(() => {
    if (!user) {
      // 游客：喂示例数据，不发任何请求（401 会被全局踢回登录页）
      useResumeStore.setState({ resumes: [DEMO_RESUME], templates: DEMO_TEMPLATES, loading: false, error: null });
      return;
    }
    // 登录后先清掉示例，避免和真实列表混在一起
    if (useResumeStore.getState().resumes.some((r) => r.id < 0)) {
      useResumeStore.setState({ resumes: [], templates: [] });
    }
    fetchResumes();
    fetchTemplates();
  }, [user, fetchResumes, fetchTemplates]);

  const handleCreate = async () => {
    if (!user) return promptLogin();
    const defaultTemplate = templates.find((t) => t.is_default) || templates[0];
    const resume = await createResume({
      title: "未命名简历",
      template_id: defaultTemplate?.id || 1,
    });
    navigate(`/resumes/${resume.id}`);
  };

  const handleImportPDF = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setImporting(true);
    try {
      const formData = new FormData();
      formData.append("file", file);
      const res = await fetch("/api/resumes/import-pdf", { method: "POST", body: formData });
      notifyIfUnauthorized(res);
      if (!res.ok) throw new Error((await res.json()).detail || "导入失败");
      const resume = await res.json();
      await fetchResumes();
      navigate(`/resumes/${resume.id}`);
    } catch (err) {
      alert("导入失败：" + ((err as Error).message || "请检查文件格式"));
    } finally {
      setImporting(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const latestUpdatedAt = resumes.reduce<string | null>(
    (acc, r) => (!acc || +new Date(r.updated_at) > +new Date(acc) ? r.updated_at : acc),
    null
  );
  const headMeta = resumes.length
    ? `${resumes.length} 份简历${latestUpdatedAt ? ` · 最近更新于 ${fmtDay(latestUpdatedAt)}` : ""}`
    : "从模板开始写，或者导入现有的 PDF";

  const openNewDialog = () => {
    if (!user) return promptLogin();
    setNewDialogOpen(true);
  };

  const pickPdf = () => fileInputRef.current?.click();

  return (
    <div className="page-shell">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 animate-fade-in">
        <div className="min-w-0">
          <div className="text-[12px] text-muted">工作区 / 简历管理</div>
          <h1 className="mt-1.5 text-[26px] font-semibold leading-[1.15] tracking-[-.01em] text-ink">我的简历</h1>
          <p className="mt-[7px] text-[13px] text-muted">{headMeta}</p>
        </div>
        <div className="flex items-center gap-2 pt-0.5">
          <input ref={fileInputRef} type="file" accept=".pdf" onChange={handleImportPDF} className="hidden" />
          <button
            onClick={openNewDialog}
            disabled={importing}
            data-tour="create-resume"
            className="rounded-full bg-blue px-[17px] py-[9px] text-[13.5px] font-semibold text-white transition-all hover:bg-blue/90 active:scale-95 disabled:opacity-50"
          >
            {importing ? (
              <span className="inline-flex items-center gap-1.5">
                <span className="w-1.5 h-1.5 bg-white/60 rounded-full animate-bounce" />
                <span className="w-1.5 h-1.5 bg-white/60 rounded-full animate-bounce [animation-delay:0.15s]" />
                <span className="w-1.5 h-1.5 bg-white/60 rounded-full animate-bounce [animation-delay:0.3s]" />
                解析中...
              </span>
            ) : (
              "+ 新建简历"
            )}
          </button>
        </div>
      </div>

      {/* Loading state */}
      {loading && (
        <div className="flex justify-center py-12">
          <LoadingDots />
        </div>
      )}

      {/* Empty state */}
      {!loading && resumes.length === 0 && (
        <div
          className="mx-auto mt-8 max-w-[560px] rounded-xl bg-surface px-8 py-10 text-center"
          style={entrance(mounted, 0.1)}
        >
          <h3 className="text-[15px] font-semibold text-ink">还没有简历</h3>
          <p className="mx-auto mt-2 max-w-[420px] text-[13px] leading-[1.65] text-slate text-pretty">
            新建一份从模板开始写，或者导入现有的 PDF —— AI 会自动解析成可编辑的区块。
          </p>
          <div className="mt-5 flex items-center justify-center gap-2">
            <button
              onClick={openNewDialog}
              disabled={importing}
              className="rounded-full bg-blue px-[17px] py-[9px] text-[13.5px] font-semibold text-white transition-all hover:bg-blue/90 active:scale-95 disabled:opacity-50"
            >
              {importing ? "解析中…" : "+ 新建简历"}
            </button>
          </div>
        </div>
      )}

      {/* Resume rows */}
      {!loading && resumes.length > 0 && (
        <ul className="mt-6 -mx-2.5 border-t border-hairline">
          {resumes.map((resume, i) => {
            const progress = calculateResumeProgress(resume, getRequiredKeys());
            const template = templates.find((t) => t.id === resume.template_id);
            return (
              <li
                key={resume.id}
                className="border-t border-hairline/60 first:border-t-0"
                style={entrance(mounted, 0.08 + 0.05 * i)}
              >
                <div
                  onClick={() => (user ? navigate(`/resumes/${resume.id}`) : promptLogin())}
                  className="group grid cursor-pointer grid-cols-[32px_minmax(0,1fr)_auto_auto_auto_14px] items-center gap-3.5 rounded-lg px-2.5 py-3.5 transition-colors hover:bg-surface max-[700px]:grid-cols-[32px_minmax(0,1fr)_14px]"
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-surface text-slate group-hover:bg-[#ececea]">
                    <FileText size={16} />
                  </span>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[15px] font-semibold text-ink">{resume.title}</span>
                      {!!resume.variant_count && (
                        <span className="shrink-0 rounded-full bg-blue-light px-2 py-[1.5px] text-[11.5px] font-medium text-blue">
                          {resume.variant_count} 个岗位版本
                        </span>
                      )}
                    </div>
                    <div className="mt-1 truncate text-[13px] text-muted">
                      目标：{resume.target_position || "未填目标职位"} · {template?.name || "默认模板"}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2 max-[700px]:hidden">
                    <span className="min-w-[34px] text-right text-[12.5px] tabular-nums text-slate">
                      <AnimatedNumber value={progress} />%
                    </span>
                    <span className="inline-block h-1 w-[72px] overflow-hidden rounded-[2px] bg-[#f1f0ee]">
                      <i
                        className="block h-full rounded-[2px] bg-blue transition-all duration-700 ease-out"
                        style={{ width: mounted ? `${progress}%` : "0%" }}
                      />
                    </span>
                  </div>
                  <span className="shrink-0 text-[12px] tabular-nums text-muted max-[700px]:hidden">
                    {fmtDay(resume.updated_at)}
                  </span>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!user) return promptLogin();
                      setDeleteTarget(resume.id);
                    }}
                    className="shrink-0 text-[12px] text-red/60 opacity-0 transition-opacity hover:text-red hover:underline group-hover:opacity-80 max-[700px]:hidden"
                  >
                    删除
                  </button>
                  <span className="text-[15px] leading-none text-[#c9c8c5]">›</span>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {/* Job recommendations：只有登录后才拉岗位缓存，游客不请求 */}
      {user && <JobRecommend />}

      {/* Delete confirmation */}
      <ConfirmDialog
        open={deleteTarget !== null}
        title="删除简历"
        message={
          resumes.find((r) => r.id === deleteTarget)?.variant_count
            ? "删除后无法恢复，其下的岗位版本也会一并删除。确定要删除这份简历吗？"
            : "删除后无法恢复，确定要删除这份简历吗？"
        }
        confirmLabel="确认删除"
        onConfirm={async () => {
          if (deleteTarget !== null) {
            await deleteResume(deleteTarget);
            setDeleteTarget(null);
          }
        }}
        onCancel={() => setDeleteTarget(null)}
      />
      {/* 新建简历：模板 / 导入 PDF 二选一 */}
      {newDialogOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center"
          onClick={() => setNewDialogOpen(false)}
        >
          <div className="absolute inset-0 bg-[oklch(12%_0.008_250)]/60 backdrop-blur-sm" />
          <div
            role="dialog"
            aria-modal="true"
            className="relative mx-4 w-full max-w-md rounded-xl border border-hairline bg-canvas p-6 shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-semibold text-ink">新建简历</h3>
            <p className="mt-1 mb-4 text-sm text-slate">从空白模板开始填写，或者导入现有的 PDF 简历。</p>
            <div className="space-y-2">
              <button
                onClick={() => {
                  setNewDialogOpen(false);
                  handleCreate();
                }}
                className="w-full rounded-xl border border-hairline px-4 py-3 text-left transition-colors hover:border-blue/40 hover:bg-surface"
              >
                <div className="text-sm font-medium text-ink">从模板开始</div>
                <div className="text-xs text-muted">预置常用区块，逐块填写内容</div>
              </button>
              <button
                onClick={() => {
                  setNewDialogOpen(false);
                  pickPdf();
                }}
                disabled={importing}
                className="w-full rounded-xl border border-hairline px-4 py-3 text-left transition-colors hover:border-blue/40 hover:bg-surface disabled:opacity-50"
              >
                <div className="text-sm font-medium text-ink">导入 PDF 简历</div>
                <div className="text-xs text-muted">上传现有简历，AI 自动解析为可编辑区块</div>
              </button>
            </div>
            <div className="mt-4 flex justify-end">
              <button
                onClick={() => setNewDialogOpen(false)}
                className="rounded-full border border-hairline px-4 py-2 text-sm font-medium text-ink transition-colors hover:bg-surface"
              >
                取消
              </button>
            </div>
          </div>
        </div>
      )}

      {loginDialog}
    </div>
  );
}
