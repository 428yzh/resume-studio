import { useEffect, useState } from "react";
import { useResumeStore } from "@core/stores/resumeStore";
import { useSkillStore } from "@core/stores/skillStore";
import ConfirmDialog from "@web/components/ConfirmDialog";
import type { Resume } from "@core/models/resume";

interface Props {
  resume: Resume;
  /** force=true 跳过未保存确认（删除版本后必须离开） */
  onSwitch: (id: number, force?: boolean) => void;
}

/** 基础版本 / 岗位版本切换条 + 新建 / 删除岗位版本 */
export default function ResumeVariantBar({ resume, onSwitch }: Props) {
  const { variants, resumes, fetchVariants, createVariant, deleteResume } = useResumeStore();
  const { analyses, fetchAnalyses } = useSkillStore();

  const baseId = resume.parent_resume_id ?? resume.id;
  const isBase = !resume.parent_resume_id;
  const baseTitle = resumes.find((r) => r.id === baseId)?.title || "基础版本";

  const [open, setOpen] = useState(false);
  const [jdId, setJdId] = useState("");
  const [position, setPosition] = useState("");
  const [company, setCompany] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");
  const [created, setCreated] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    fetchVariants(baseId);
  }, [baseId, fetchVariants]);

  const handleOpen = () => {
    setOpen((v) => !v);
    setCreated(null);
    if (analyses.length === 0) fetchAnalyses();
  };

  const handleCreate = async () => {
    if (!jdId && !position.trim()) {
      setCreateError("请选择 JD 或填写目标岗位");
      return;
    }
    setCreating(true);
    setCreateError("");
    try {
      const variant = await createVariant(baseId, {
        jd_analysis_id: jdId ? Number(jdId) : null,
        target_position: position.trim(),
        target_company: company.trim(),
      });
      setOpen(false);
      setJdId("");
      setPosition("");
      setCompany("");
      setCreated(`已创建「${variant.title}」，点击上方标签切换`);
    } catch {
      setCreateError("创建失败，请重试");
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await deleteResume(resume.id);
      onSwitch(baseId, true);
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  return (
    <div className="mb-4">
      <div className="flex flex-wrap items-center gap-2">
        <button
          onClick={() => !isBase && onSwitch(baseId)}
          title={baseTitle}
          className={`rounded-full px-4 py-1.5 text-xs font-medium transition-all ${
            isBase ? "bg-ink text-white" : "bg-surface text-slate hover:text-ink"
          }`}
        >
          基础版本
        </button>
        {variants.filter((v) => v.parent_resume_id === baseId).map((v) => (
          <button
            key={v.id}
            onClick={() => v.id !== resume.id && onSwitch(v.id)}
            title={v.title}
            className={`rounded-full px-4 py-1.5 text-xs font-medium transition-all ${
              v.id === resume.id ? "bg-ink text-white" : "bg-surface text-slate hover:text-ink"
            }`}
          >
            {v.target_company || v.target_position || v.title}
          </button>
        ))}
        {isBase && (
          <button
            onClick={handleOpen}
            className="rounded-full px-3 py-1.5 text-xs font-medium text-blue border border-dashed border-blue/40 hover:bg-blue/5"
          >
            + 岗位版本
          </button>
        )}
        {!isBase && (
          <button
            onClick={() => setConfirmDelete(true)}
            className="text-xs text-red/60 hover:text-red"
          >
            删除此版本
          </button>
        )}
      </div>

      {created && <p className="text-xs text-green mt-2">{created}</p>}

      {open && isBase && (
        <div className="mt-3 bg-surface rounded-xl border border-hairline p-4 space-y-3">
          <p className="text-xs text-slate">
            岗位版本会复制当前<strong>已保存</strong>的内容，未保存的修改不会带过去。
          </p>
          <select
            value={jdId}
            onChange={(e) => setJdId(e.target.value)}
            className="w-full border border-hairline rounded-lg px-3 py-2 text-sm bg-canvas outline-none focus:border-blue"
          >
            <option value="">不关联 JD（手动填写岗位）</option>
            {analyses.map((a) => (
              <option key={a.id} value={a.id}>
                {[a.company, a.position || a.title].filter(Boolean).join(" · ")}
              </option>
            ))}
          </select>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            <input
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder="目标公司（选 JD 可留空）"
              className="border border-hairline rounded-lg px-3 py-2 text-sm bg-canvas outline-none focus:border-blue"
            />
            <input
              value={position}
              onChange={(e) => setPosition(e.target.value)}
              placeholder="目标岗位（选 JD 可留空）"
              className="border border-hairline rounded-lg px-3 py-2 text-sm bg-canvas outline-none focus:border-blue"
            />
          </div>
          {createError && <p className="text-xs text-red">{createError}</p>}
          <div className="flex justify-end gap-2">
            <button
              onClick={() => setOpen(false)}
              className="rounded-full px-4 py-1.5 text-xs border border-hairline hover:bg-canvas"
            >
              取消
            </button>
            <button
              onClick={handleCreate}
              disabled={creating}
              className="bg-blue text-white rounded-full px-4 py-1.5 text-xs font-semibold hover:bg-blue/90 disabled:opacity-50"
            >
              {creating ? "创建中..." : "创建岗位版本"}
            </button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmDelete}
        title="删除岗位版本"
        message="将删除这个岗位版本及其内容（基础版本不受影响），未保存的修改也会丢失。确定删除吗？"
        confirmLabel={deleting ? "删除中..." : "确认删除"}
        onConfirm={handleDelete}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>
  );
}
