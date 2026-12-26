import { useEffect, useState, useRef, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { useSkillStore } from "@core/stores/skillStore";
import { useAuthStore } from "@core/stores/authStore";
import { DEMO_JD, DEMO_JD_ANALYSES, DEMO_SKILLS } from "@core/demo/demoContent";
import { useLoginPrompt } from "@web/hooks/useLoginPrompt";
import { Trash, Check, X, PencilSimple, CaretDown } from "@phosphor-icons/react";
import type { JDAnalysis, TechStackItem } from "@core/models/jd";
import { normalizeSkillName, findSimilarSkill } from "@core/models/skill";
import { api, notifyIfUnauthorized } from "@core/api/client";
import AIErrorBox from "@web/components/AIErrorBox";
import AppTour from "@web/components/AppTour";
import ElapsedTime from "@web/components/ElapsedTime";
import { isUnavailable, hasUnavailableField } from "@core/services/aiDegrade";

interface Insight {
  title?: string;
  content?: string;
}

interface AnalysisResult {
  /** 五个固定维度：业务 / 团队 / 职级 / 薪资 / 产出（2026-10-24 起） */
  insights?: Insight[];
  /** 改版前的字段，只用来兜底老记录 */
  role_summary?: string;
  key_requirements?: string[];
  experience_years?: string;
  education?: string;
}

/** Notion 风按钮（v2 设计语言：小圆角、无阴影、无胶囊） */
const BTN_PRIMARY =
  "inline-flex items-center gap-1.5 rounded-md bg-blue px-3 py-1.5 text-[13px] font-medium text-white transition-colors hover:bg-blue/90 disabled:cursor-not-allowed disabled:opacity-40";
const BTN_SECONDARY =
  "inline-flex items-center gap-1.5 rounded-md bg-[#efefed] px-3 py-1.5 text-[13px] font-medium text-charcoal transition-colors hover:bg-[#e8e8e5] disabled:cursor-not-allowed disabled:opacity-40";
const BTN_GHOST =
  "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[13px] text-slate transition-colors hover:bg-[#efefed] hover:text-ink disabled:opacity-40";

export default function JDAnalysis() {
  const {
    currentAnalysis, analyses, loading, error, analyzeJD, fetchAnalyses, fetchAnalysis, skills, fetchSkills,
    // 生成任务状态在 store 里：切页 / 返回后「正在生成」的提示还在
    techQuestions, techQuestionsLoading, techQuestionsErrors, loadTechQuestions,
    // 等待计时锚点：请求发出时刻记在 store，切页回来不归零
    jdAnalyzeStartedAt, cancelAnalyzeJD, techQuestionsStartedAt,
  } = useSkillStore();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const { promptLogin, loginDialog } = useLoginPrompt();
  /** 勾选待批量导入的技术（键是技术名） */
  const [selectedTechs, setSelectedTechs] = useState<Set<string>>(new Set());
  const [importing, setImporting] = useState(false);
  const [importMsg, setImportMsg] = useState("");
  /** 勾选的项里有相似技能时，先让用户确认一次再导（相似 ≠ 同名，不替用户合并） */
  const [similarConfirm, setSimilarConfirm] = useState<{ name: string; existing: string }[] | null>(null);

  const [jdText, setJdText] = useState("");
  const [company, setCompany] = useState("");
  const [position, setPosition] = useState("");
  /** 输入态：进页面先给编辑器 + 左侧历史，而不是直接甩一份结果 */
  const [showInput, setShowInput] = useState(true);
  const [activeTech, setActiveTech] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  /** 图片 OCR 的等待锚点：不走 store（离开页面请求就没了，没必要伪装后台） */
  const [imageStartedAt, setImageStartedAt] = useState<number | null>(null);
  const [justAnalyzed, setJustAnalyzed] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [renamingId, setRenamingId] = useState<number | null>(null);
  const [renameText, setRenameText] = useState("");

  // Image upload
  const [inputMode, setInputMode] = useState<"text" | "image">("text");
  const [selectedImages, setSelectedImages] = useState<File[]>([]);
  const [imagePreviews, setImagePreviews] = useState<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const waiting = jdAnalyzeStartedAt !== null || imageStartedAt !== null;
  const view: "loading" | "input" | "result" = waiting
    ? "loading"
    : showInput || !currentAnalysis
      ? "input"
      : "result";

  useEffect(() => {
    if (!user) {
      // 游客：看示例 JD，不发请求（分析 / 导入 / 出题都走登录提示）
      useSkillStore.setState({
        analyses: DEMO_JD_ANALYSES,
        currentAnalysis: DEMO_JD,
        skills: DEMO_SKILLS,
        loading: false,
        error: null,
      });
      return;
    }
    // 登录后清掉示例：负 id 的 currentAnalysis 会被当成真实详情
    if (useSkillStore.getState().currentAnalysis?.id === DEMO_JD.id) {
      useSkillStore.setState({ currentAnalysis: null });
    }
    if (useSkillStore.getState().skills.some((s) => s.id < 0)) {
      useSkillStore.setState({ skills: [] });
    }
    fetchAnalyses();
    fetchSkills();  // 「已导入」按技能库实际列表判定，不是进页面点过几次

    // Parse URL params for BOSS extension import
    const params = new URLSearchParams(window.location.search);
    const jdFromUrl = params.get("jd_text");
    const companyFromUrl = params.get("company");
    const positionFromUrl = params.get("position");
    const analysisIdFromUrl = params.get("analysis_id");

    if (analysisIdFromUrl) {
      fetchAnalysis(Number(analysisIdFromUrl));
      setShowInput(false);
    } else if (jdFromUrl) {
      setJdText(decodeURIComponent(jdFromUrl));
      setCompany(decodeURIComponent(companyFromUrl || ""));
      setPosition(decodeURIComponent(positionFromUrl || ""));
      setShowInput(true);
      // Auto-trigger analysis
      setTimeout(() => {
        const btn = document.querySelector("[data-auto-analyze]") as HTMLButtonElement;
        btn?.click();
      }, 100);
    }
  }, [user, fetchAnalyses, fetchSkills, fetchAnalysis]);

  const analysisId = currentAnalysis?.id;
  useEffect(() => {
    // 换了一份 JD，之前的勾选和导入提示就不再对应它了
    setSelectedTechs(new Set());
    setImportMsg("");
    setSimilarConfirm(null);
    setActiveTech(null);
  }, [analysisId]);

  const handleAnalyze = async () => {
    if (!user) return promptLogin();
    if (!jdText.trim()) return;
    try {
      const result = await analyzeJD(jdText, company, position);
      setShowInput(false);
      // 只有「这次真的分析成功」才弹结果页导览：降级壳不算
      if (result && !hasUnavailableField(result)) setJustAnalyzed(true);
    } catch {
      // 失败 / 取消：错误与等待态都在 store 里收掉了，留在输入态即可（文本还在）
    }
  };

  const handleCancelAnalyze = () => {
    cancelAnalyzeJD();
    setShowInput(true);
  };

  /** 回到输入态：清空是为「分析新的 JD」，预填是「重新分析」 */
  const openInput = (prefill?: JDAnalysis) => {
    if (prefill) {
      setJdText(prefill.jd_text || "");
      setCompany(prefill.company || "");
      setPosition(prefill.position || "");
    } else {
      setJdText("");
      setCompany("");
      setPosition("");
    }
    useSkillStore.setState({ error: null });
    setHistoryOpen(false);
    setShowInput(true);
  };

  const openAnalysis = (id: number) => {
    if (!user) return promptLogin();
    setHistoryOpen(false);
    setShowInput(false);
    void fetchAnalysis(id);
  };

  const addImages = (files: FileList | File[]) => {
    const newFiles = Array.from(files).filter((f) => f.type.startsWith("image/"));
    if (newFiles.length === 0) return;
    setSelectedImages((prev) => [...prev, ...newFiles]);
    newFiles.forEach((file) => {
      const reader = new FileReader();
      reader.onload = () => setImagePreviews((prev) => [...prev, reader.result as string]);
      reader.readAsDataURL(file);
    });
  };

  const removeImage = (index: number) => {
    setSelectedImages((prev) => prev.filter((_, i) => i !== index));
    setImagePreviews((prev) => prev.filter((_, i) => i !== index));
  };

  const handleImageSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      addImages(e.target.files);
      e.target.value = "";
    }
  };

  const handleAnalyzeImage = async () => {
    if (!user) return promptLogin();
    if (selectedImages.length === 0 || imageStartedAt !== null) return;
    setImageStartedAt(Date.now());
    try {
      const formData = new FormData();
      selectedImages.forEach((f) => formData.append("file", f));
      if (company) formData.append("company", company);
      if (position) formData.append("position", position);

      const resp = await fetch("/api/jd/analyze-image", {
        method: "POST",
        body: formData,
      });
      notifyIfUnauthorized(resp);
      if (!resp.ok) {
        const err = await resp.json();
        throw new Error(err.detail || "分析失败");
      }
      const result = await resp.json();
      useSkillStore.setState({ currentAnalysis: result });
      setShowInput(false);
      setSelectedImages([]);
      setImagePreviews([]);
      if (!hasUnavailableField(result)) setJustAnalyzed(true);
      await fetchAnalyses();
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setImageStartedAt(null);
    }
  };

  // Paste images from clipboard
  const handlePaste = useCallback((e: ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const imageFiles: File[] = [];
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith("image/")) {
        const file = items[i].getAsFile();
        if (file) imageFiles.push(file);
      }
    }
    if (imageFiles.length > 0) {
      e.preventDefault();
      addImages(imageFiles);
    }
  }, []);

  useEffect(() => {
    if (inputMode === "image") {
      document.addEventListener("paste", handlePaste);
      return () => document.removeEventListener("paste", handlePaste);
    }
  }, [inputMode, handlePaste]);

  const handleLoadQuestions = async (techName: string, category: string, requiredLevel: string = "了解") => {
    if (!user) return promptLogin(); // 缓存也走服务端，游客不能读
    if (techQuestionsLoading[techName]) return; // 生成中重复点不重复发请求
    if (techQuestions[techName]?.questions.length) {
      setActiveTech(activeTech === techName ? null : techName);
      return;
    }
    setActiveTech(techName);
    await loadTechQuestions(techName, category, requiredLevel);
  };

  const analysisResult: AnalysisResult | null = currentAnalysis
    ? (currentAnalysis.analysis_result as AnalysisResult)
    : null;
  const insights = (Array.isArray(analysisResult?.insights) ? analysisResult.insights : []).filter(
    (i): i is { title: string; content: string } =>
      Boolean(i?.title?.trim() && i?.content?.trim() && !isUnavailable(i.content))
  );

  const skillNames = skills.map((s) => s.name);
  const importedNames = new Set(skillNames.map(normalizeSkillName));
  /** 能勾的只有还没导入的（已导入的行复选框是禁用+选中态，只是保持左对齐） */
  const importable = (currentAnalysis?.tech_stack ?? []).filter((t) => !importedNames.has(normalizeSkillName(t.name)));
  const importedCount = (currentAnalysis?.tech_stack.length ?? 0) - importable.length;
  const allSelected = importable.length > 0 && importable.every((t) => selectedTechs.has(t.name));

  const toggleTech = (name: string) => {
    setSelectedTechs((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const doBulkImport = async (toImport: TechStackItem[]) => {
    if (!currentAnalysis || toImport.length === 0 || importing) return;
    setImporting(true);
    setImportMsg("");
    try {
      const source = `JD分析: ${currentAnalysis.company || currentAnalysis.title || currentAnalysis.position || "未知"}`;
      const result = await api.post<{ created: string[]; skipped: string[] }>("/api/skills/bulk", {
        items: toImport.map((t) => ({ name: t.name, category: t.category, source })),
      });
      await fetchSkills();  // 「已导入」= 技能库实际列表，导完必须刷新
      setSelectedTechs(new Set());
      setImportMsg(
        result.skipped.length
          ? `已导入 ${result.created.length} 项，跳过已存在的 ${result.skipped.length} 项`
          : `已导入 ${result.created.length} 项`
      );
    } catch {
      setImportMsg("导入失败，请重试");
    } finally {
      setImporting(false);
    }
  };

  /** 相似（React vs React.js）不自动合并：先确认，避免静默建出两条像同一个技术的技能 */
  const requestImport = async (toImport: TechStackItem[]) => {
    if (!user) return promptLogin();
    if (toImport.length === 0) return;
    const similar = toImport
      .map((t) => ({ name: t.name, existing: findSimilarSkill(t.name, skillNames) }))
      .filter((x): x is { name: string; existing: string } => Boolean(x.existing));
    if (similar.length > 0) {
      setSelectedTechs(new Set(toImport.map((t) => t.name)));
      setSimilarConfirm(similar);
      return;
    }
    await doBulkImport(toImport);
  };

  const handleBulkImport = () => {
    if (!currentAnalysis) return;
    void requestImport(currentAnalysis.tech_stack.filter((t) => selectedTechs.has(t.name)));
  };

  const getCategoryColor = (category: string) => {
    switch (category) {
      case "前端": return "bg-[#e9eefc] text-[#2f56c7]";
      case "后端": return "bg-green-light text-green";
      case "数据库": return "bg-amber-light text-amber";
      default: return "bg-surface text-slate";
    }
  };

  const getLevelColor = (level: string) => {
    switch (level) {
      case "精通": return "text-green";
      case "熟悉": return "text-charcoal";
      default: return "text-muted";
    }
  };

  const getDifficultyLabel = (difficulty: string) => {
    switch (difficulty) {
      case "easy": return "简单";
      case "hard": return "困难";
      default: return "中等";
    }
  };

  const getDifficultyColor = (difficulty: string) => {
    switch (difficulty) {
      case "easy": return "bg-green-light text-green";
      case "hard": return "bg-red-light text-red";
      default: return "bg-amber-light text-amber";
    }
  };

  const analysisLabel = (a: { company: string; position: string; title: string; id: number }) =>
    [a.company, a.position].filter(Boolean).join(" · ") || a.title || `分析 #${a.id}`;

  /* ── 输入态：左侧历史常驻，右侧编辑器 ─────────────────── */
  const renderInput = () => (
    <div className="page-shell">
      <div>
        <div className="text-[12px] text-muted">工作区 / JD 分析</div>
        <h1 className="mt-1.5 text-[26px] font-semibold leading-[1.15] tracking-[-.01em] text-ink">JD 分析</h1>
        <div className="mt-[7px] text-[13px] text-muted">粘贴职位描述，或导入图片 / BOSS 职位链接</div>
      </div>

      <div className="mt-6 grid grid-cols-1 items-start gap-6 min-[980px]:grid-cols-[192px_minmax(0,1fr)] min-[1180px]:grid-cols-[224px_minmax(0,1fr)] min-[1180px]:gap-12">
        {/* 历史轨道：用户进来先看到「有哪些」，不是一堵空输入框；手机上排到编辑器后面 */}
        <div className="order-2 min-[980px]:order-none">
          <div className="flex items-baseline gap-2 px-2 pb-2 text-xs font-medium text-muted">
            最近分析
            {analyses.length > 0 && <span className="text-[11px] font-normal">{analyses.length}</span>}
          </div>
          {analyses.length === 0 ? (
            <p className="px-2 text-xs text-muted">还没有分析记录</p>
          ) : (
            <div className="space-y-0.5">
              {analyses.map((a) => (
                <div key={a.id} className="group flex items-center rounded-md hover:bg-surface">
                  {renamingId === a.id ? (
                    <div className="flex w-full items-center gap-1 px-1 py-1">
                      <input
                        value={renameText}
                        onChange={(e) => setRenameText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            void useSkillStore.getState().updateAnalysis(a.id, { title: renameText });
                            setRenamingId(null);
                          }
                          if (e.key === "Escape") setRenamingId(null);
                        }}
                        className="min-w-0 flex-1 rounded border border-hairline px-1.5 py-1 text-xs text-ink outline-none focus:border-blue"
                        autoFocus
                        placeholder={analysisLabel(a)}
                      />
                      <button
                        onClick={() => {
                          void useSkillStore.getState().updateAnalysis(a.id, { title: renameText });
                          setRenamingId(null);
                        }}
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-green hover:bg-surface"
                        title="保存"
                      >
                        <Check size={12} />
                      </button>
                      <button
                        onClick={() => setRenamingId(null)}
                        className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate hover:bg-surface"
                        title="取消"
                      >
                        <X size={12} />
                      </button>
                    </div>
                  ) : (
                    <>
                      <button onClick={() => openAnalysis(a.id)} className="min-w-0 flex-1 px-2 py-1.5 text-left">
                        <div className="truncate text-[13.5px] font-medium leading-[1.45] text-ink">{analysisLabel(a)}</div>
                        <div className="mt-0.5 text-[11.5px] text-muted">
                          {new Date(a.created_at).toLocaleDateString("zh-CN")}
                        </div>
                      </button>
                      <div className="flex shrink-0 items-center pr-1 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
                        <button
                          onClick={() => {
                            if (!user) return promptLogin();
                            setRenamingId(a.id);
                            setRenameText(analysisLabel(a));
                          }}
                          className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-[#efefed] hover:text-ink"
                          title="重命名"
                        >
                          <PencilSimple size={12} />
                        </button>
                        {confirmDeleteId === a.id ? (
                          <>
                            <button
                              onClick={async () => {
                                try {
                                  await useSkillStore.getState().deleteAnalysis(a.id);
                                } catch { /* 错误已进 store */ }
                                setConfirmDeleteId(null);
                              }}
                              className="flex h-6 w-6 items-center justify-center rounded text-red hover:bg-red-light"
                              title="确认删除"
                            >
                              <Check size={12} />
                            </button>
                            <button
                              onClick={() => setConfirmDeleteId(null)}
                              className="flex h-6 w-6 items-center justify-center rounded text-slate hover:bg-[#efefed]"
                              title="取消"
                            >
                              <X size={12} />
                            </button>
                          </>
                        ) : (
                          <button
                            onClick={() => (user ? setConfirmDeleteId(a.id) : promptLogin())}
                            className="flex h-6 w-6 items-center justify-center rounded text-muted hover:bg-red-light hover:text-red"
                            title="删除"
                          >
                            <Trash size={12} />
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 编辑器 */}
        <div className="max-w-[760px] min-w-0">
          <div className="flex gap-4">
            <div className="min-w-0 flex-1">
              <label className="mb-1 block text-xs text-muted">公司名称</label>
              <input
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                placeholder="如：字节跳动"
                className="w-full rounded-md border border-hairline bg-canvas px-2.5 py-[7px] text-sm text-ink outline-none focus:border-blue focus:ring-2 focus:ring-blue/10"
              />
            </div>
            <div className="min-w-0 flex-1">
              <label className="mb-1 block text-xs text-muted">职位名称</label>
              <input
                value={position}
                onChange={(e) => setPosition(e.target.value)}
                placeholder="如：前端工程师"
                className="w-full rounded-md border border-hairline bg-canvas px-2.5 py-[7px] text-sm text-ink outline-none focus:border-blue focus:ring-2 focus:ring-blue/10"
              />
            </div>
          </div>

          <div className="mt-4 flex gap-4 text-[13px]">
            <button
              onClick={() => setInputMode("text")}
              className={`border-b-2 pb-1 transition-colors ${
                inputMode === "text" ? "border-ink font-medium text-ink" : "border-transparent text-slate hover:text-ink"
              }`}
            >
              文本输入
            </button>
            <button
              onClick={() => setInputMode("image")}
              className={`border-b-2 pb-1 transition-colors ${
                inputMode === "image" ? "border-ink font-medium text-ink" : "border-transparent text-slate hover:text-ink"
              }`}
            >
              图片上传
            </button>
          </div>

          {inputMode === "text" ? (
            <div className="mt-3">
              <textarea
                value={jdText}
                onChange={(e) => setJdText(e.target.value)}
                placeholder="在此粘贴职位描述（JD）…"
                className="min-h-[340px] w-full resize-y rounded-lg border border-hairline bg-canvas px-4 py-4 text-sm leading-[1.75] text-ink outline-none placeholder:text-muted focus:border-[#d4d4d0]"
              />
              <div className="mt-3 flex items-center gap-2">
                <button
                  data-auto-analyze
                  onClick={handleAnalyze}
                  disabled={!jdText.trim() || loading}
                  className={BTN_PRIMARY}
                >
                  分析 JD
                </button>
                <button
                  onClick={() => { setJdText(""); setCompany(""); setPosition(""); }}
                  disabled={!jdText && !company && !position}
                  className={BTN_GHOST}
                >
                  清空
                </button>
                <span className="ml-auto text-xs text-muted">支持 Ctrl+V 直接粘贴截图</span>
              </div>
            </div>
          ) : (
            <div className="mt-3">
              <div className="rounded-lg border border-dashed border-hairline p-5 transition-colors hover:border-[#d4d4d0]">
                {imagePreviews.length > 0 ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap gap-3">
                      {imagePreviews.map((src, i) => (
                        <div key={i} className="group relative">
                          <img
                            src={src}
                            alt={`JD 截图 ${i + 1}`}
                            className="h-28 w-28 rounded-md border border-hairline object-cover"
                          />
                          <button
                            onClick={() => removeImage(i)}
                            className="absolute -right-2 -top-2 flex h-5 w-5 items-center justify-center rounded-full bg-red text-xs text-white opacity-0 transition-opacity group-hover:opacity-100"
                          >
                            ✕
                          </button>
                        </div>
                      ))}
                      <button
                        onClick={() => fileInputRef.current?.click()}
                        className="flex h-28 w-28 flex-col items-center justify-center gap-1 rounded-md border-2 border-dashed border-hairline text-muted transition-colors hover:border-blue/40 hover:text-blue"
                      >
                        <span className="text-lg font-light">+</span>
                        <span className="text-xs">添加</span>
                      </button>
                    </div>
                    <p className="text-xs text-muted">已选择 {selectedImages.length} 张图片 · 可继续 Ctrl+V 粘贴</p>
                  </div>
                ) : (
                  <div onClick={() => fileInputRef.current?.click()} className="cursor-pointer space-y-2 py-8 text-center">
                    <p className="text-sm font-medium text-charcoal">点击上传 JD 截图</p>
                    <p className="text-xs text-muted">支持 PNG、JPG，最大 10MB，支持 Ctrl+V 粘贴</p>
                  </div>
                )}
                <input ref={fileInputRef} type="file" accept="image/*" multiple onChange={handleImageSelect} className="hidden" />
              </div>
              <div className="mt-3 flex items-center gap-2">
                <button
                  onClick={handleAnalyzeImage}
                  disabled={selectedImages.length === 0 || imageStartedAt !== null}
                  className={BTN_PRIMARY}
                >
                  {imageStartedAt !== null ? "OCR 识别中…" : "分析 JD"}
                </button>
                <span className="ml-auto text-xs text-muted">识别后自动走同一套分析</span>
              </div>
            </div>
          )}

          {error && <p className="mt-3 text-xs text-red">{error}</p>}
        </div>
      </div>
    </div>
  );

  /* ── 分析中：真实计时 + 骨架，不做假进度 ───────────────── */
  const renderWaiting = () => (
    <div className="page-shell">
      <div>
        <div className="text-[12px] text-muted">工作区 / JD 分析</div>
        <h1 className="mt-1.5 text-[26px] font-semibold leading-[1.15] tracking-[-.01em] text-muted">
          {company || position ? [company, position].filter(Boolean).join(" · ") : "正在分析 JD"}
        </h1>
        <div className="mt-[7px] text-[13px] text-muted">
          刚刚提交 · {imageStartedAt !== null ? "图片输入" : "文本输入"}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2.5 rounded-lg bg-surface px-4 py-3 text-[13.5px] text-charcoal">
        <span className="h-[7px] w-[7px] shrink-0 animate-pulse rounded-full bg-blue" />
        <span>正在分析职位描述</span>
        <span className="tabular-nums text-muted">
          <ElapsedTime startedAt={jdAnalyzeStartedAt ?? imageStartedAt} />
        </span>
        {jdAnalyzeStartedAt !== null && (
          <button onClick={handleCancelAnalyze} className={`${BTN_GHOST} ml-auto`}>
            取消分析
          </button>
        )}
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted">
        通常需要几十秒。可以先切到别的页面，分析会继续；请勿关闭或刷新浏览器。
      </p>

      <div className="mt-5 h-16 animate-pulse rounded-lg bg-[#f1f1ef]" />
      <div className="mt-6">
        <div className="text-xs font-medium text-muted">技术栈</div>
        <div className="mt-2 space-y-1">
          {[90, 72, 104, 84, 64, 96].map((w, i) => (
            <div key={i} className="flex items-center gap-2.5 py-[7px]">
              <span className="h-3.5 w-3.5 shrink-0 animate-pulse rounded-[3px] bg-[#f1f1ef]" />
              <span className="h-3 animate-pulse rounded bg-[#f1f1ef]" style={{ width: w }} />
              <span className="h-2.5 w-9 animate-pulse rounded bg-[#f1f1ef]" />
              <span className="ml-auto h-2.5 w-16 animate-pulse rounded bg-[#f1f1ef]" />
            </div>
          ))}
        </div>
      </div>
      <div className="mt-6">
        <div className="text-xs font-medium text-muted">核心要求</div>
        <div className="mt-3 space-y-2.5">
          {[92, 78, 64].map((w) => (
            <div key={w} className="h-2.5 animate-pulse rounded bg-[#f1f1ef]" style={{ width: `${w}%` }} />
          ))}
        </div>
      </div>
    </div>
  );

  /* ── 结果态：工作台 ───────────────────────────────────── */
  const renderResult = () => {
    if (!currentAnalysis) return null;
    const techCount = currentAnalysis.tech_stack.length;
    const gapCount = importable.length;
    const source = currentAnalysis.job_url ? "BOSS直聘" : "手动录入";
    const date = new Date(currentAnalysis.created_at).toLocaleDateString("zh-CN");
    const title = [currentAnalysis.company, currentAnalysis.position].filter(Boolean).join(" · ") || currentAnalysis.title || "JD 分析";
    return (
      <div className="page-shell">
        {/* 返回历史：结果页原来只有「历史」下拉，没有回列表的入口 */}
        <button
          onClick={() => openInput()}
          className="mb-2 inline-flex items-center gap-1 text-[12.5px] text-slate transition-all hover:gap-1.5 hover:text-ink active:scale-95"
        >
          ← JD 分析
        </button>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="mt-1.5 truncate text-[26px] font-semibold leading-[1.15] tracking-[-.01em] text-ink">{title}</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <div className="relative" data-tour="jd-history">
            <button onClick={() => setHistoryOpen((v) => !v)} className={BTN_GHOST} aria-expanded={historyOpen}>
              历史
              <CaretDown size={11} />
            </button>
            {historyOpen && (
              <div className="absolute right-0 top-full z-30 mt-1 max-h-80 w-64 overflow-y-auto rounded-lg border border-hairline bg-canvas py-1 shadow-dropdown">
                {analyses.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-muted">还没有分析记录</p>
                ) : (
                  analyses.map((a) => (
                    <button
                      key={a.id}
                      onClick={() => openAnalysis(a.id)}
                      className="block w-full px-3 py-1.5 text-left hover:bg-surface"
                    >
                      <div className="truncate text-[13px] font-medium text-ink">{analysisLabel(a)}</div>
                      <div className="text-[11.5px] text-muted">
                        {new Date(a.created_at).toLocaleDateString("zh-CN")}
                      </div>
                    </button>
                  ))
                )}
                <div className="my-1 border-t border-hairline" />
                <button
                  onClick={() => openInput()}
                  className="block w-full px-3 py-1.5 text-left text-[13px] text-charcoal hover:bg-surface hover:text-ink"
                >
                  ＋ 分析新的 JD
                </button>
              </div>
            )}
          </div>
          <button onClick={() => openInput(currentAnalysis)} className={BTN_GHOST}>
            重新分析
          </button>
          <button onClick={() => openInput()} className={BTN_PRIMARY}>
            ＋ 分析新的 JD
          </button>
          </div>
        </div>

        {hasUnavailableField(currentAnalysis) && (
          <div className="mt-4">
            <AIErrorBox
              message="AI 服务暂不可用，请稍后再试"
              onRetry={() => openInput(currentAnalysis)}
              retryLabel="重新分析"
              loading={loading}
            />
          </div>
        )}
        {error && <p className="mt-3 text-xs text-red">{error}</p>}

        {/* 统计条 */}
        <div className="flex flex-wrap items-start gap-x-11 gap-y-4 pt-5">
          <div>
            <div className="text-2xl font-semibold leading-tight text-ink">{techCount}</div>
            <div className="mt-0.5 text-xs text-muted">技术栈</div>
          </div>
          <div>
            <div className="text-2xl font-semibold leading-tight text-ink">{importedCount}</div>
            <div className="mt-0.5 text-xs text-muted">已在技能库</div>
          </div>
          <div>
            <div className="text-2xl font-semibold leading-tight text-ink">{gapCount}</div>
            <div className="mt-0.5 text-xs text-muted">缺口</div>
            {techCount > 0 && (
              <div className="mt-2 h-1 w-[90px] overflow-hidden rounded-full bg-[#efefed]">
                <div className="h-full rounded-full bg-blue" style={{ width: `${(importedCount / techCount) * 100}%` }} />
              </div>
            )}
          </div>
          <div className="ml-auto text-right">
            <div className="mb-1.5 text-xs text-muted">来源</div>
            <div className="text-[13px] text-charcoal">{source} · {date}</div>
          </div>
        </div>

        {/* 五个维度：业务 / 团队 / 职级 / 薪资 / 产出 */}
        {insights.length > 0 ? (
          <div className="mt-6 grid grid-cols-1 gap-x-10 gap-y-6 border-t border-hairline pt-6 sm:grid-cols-2 min-[1180px]:grid-cols-3">
            {insights.map((item, i) => (
              <section key={i} className="min-w-0">
                <div className="flex items-baseline gap-2">
                  <span className="text-[11px] font-medium tabular-nums text-muted">{String(i + 1).padStart(2, "0")}</span>
                  <h2 className="text-[13px] font-semibold text-ink">{item.title}</h2>
                </div>
                <p className="mt-1.5 text-[13.5px] leading-[1.75] text-charcoal">{item.content}</p>
              </section>
            ))}
          </div>
        ) : (
          <div className="mt-3.5 rounded-lg bg-surface px-4 py-3 text-[13.5px] leading-relaxed text-charcoal">
            {analysisResult?.role_summary && !isUnavailable(analysisResult.role_summary)
              ? analysisResult.role_summary
              : "AI 未能生成职位概述，请重新分析。"}
            {(analysisResult?.experience_years || analysisResult?.education) && (
              <div className="mt-1.5 text-xs text-muted">
                {[analysisResult?.experience_years, analysisResult?.education].filter(Boolean).join(" · ")}
              </div>
            )}
          </div>
        )}

        <div className="mt-5 grid grid-cols-1 items-start gap-8 min-[1100px]:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] min-[1100px]:gap-11">
          {/* 技术栈 */}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-sm font-semibold text-ink">
                技术栈
                {techCount > 0 && <span className="ml-1.5 text-xs font-normal text-muted">{techCount}</span>}
              </div>
              {techCount > 0 && (
                <div data-tour="jd-import" className="flex items-center gap-3">
                  <label className="inline-flex cursor-pointer select-none items-center gap-1.5 text-xs text-slate">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      disabled={importable.length === 0}
                      onChange={() => setSelectedTechs(allSelected ? new Set() : new Set(importable.map((t) => t.name)))}
                      className="accent-blue disabled:opacity-40"
                    />
                    全选
                  </label>
                  <button
                    onClick={handleBulkImport}
                    disabled={selectedTechs.size === 0 || importing}
                    className={BTN_SECONDARY}
                  >
                    {importing ? "导入中…" : `导入选中 (${selectedTechs.size})`}
                  </button>
                </div>
              )}
            </div>

            {importMsg && <p className="mt-2 text-xs text-slate">{importMsg}</p>}
            {similarConfirm && (
              <div className="mt-2 rounded-md border border-amber/30 bg-amber/5 px-3 py-2">
                <p className="mb-2 text-xs text-slate">
                  技能库已有相似技能：
                  {similarConfirm.map((p) => `${p.existing}（本次 ${p.name}）`).join("、")}
                  。仍要导入吗？
                </p>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      const toImport = currentAnalysis.tech_stack.filter((t) => selectedTechs.has(t.name));
                      setSimilarConfirm(null);
                      void doBulkImport(toImport);
                    }}
                    disabled={importing}
                    className="rounded-md bg-amber px-2.5 py-1 text-xs font-medium text-white disabled:opacity-50"
                  >
                    仍然导入
                  </button>
                  <button onClick={() => setSimilarConfirm(null)} className="text-xs text-slate hover:text-ink">
                    取消
                  </button>
                </div>
              </div>
            )}

            {techCount > 0 ? (
              <div data-tour="jd-tech-list" className="mt-1">
                {currentAnalysis.tech_stack.map((tech, i) => {
                  const imported = importedNames.has(normalizeSkillName(tech.name));
                  const similar = imported ? null : findSimilarSkill(tech.name, skillNames);
                  const questions = techQuestions[tech.name];
                  return (
                    <div key={i}>
                      <div className="-mx-2 flex items-center gap-2.5 rounded-md px-2 py-[7px] transition-colors hover:bg-surface">
                        <input
                          type="checkbox"
                          checked={imported || selectedTechs.has(tech.name)}
                          disabled={imported}
                          onChange={() => toggleTech(tech.name)}
                          className="shrink-0 accent-blue disabled:opacity-40"
                          title={imported ? "已在技能库" : "勾选后可批量导入技能库"}
                        />
                        <button
                          onClick={() => handleLoadQuestions(tech.name, tech.category, tech.required_level)}
                          className="flex min-w-0 items-center gap-2 text-left"
                        >
                          <span className="truncate text-sm font-medium text-ink">{tech.name}</span>
                          <span className={`shrink-0 rounded-[4px] px-1.5 py-px text-[11px] font-medium ${getCategoryColor(tech.category)}`}>
                            {tech.category}
                          </span>
                          <span className={`shrink-0 text-xs ${getLevelColor(tech.required_level)}`}>
                            {tech.required_level}
                          </span>
                        </button>
                        <span className="ml-auto flex shrink-0 items-center gap-2 text-xs">
                          {imported ? (
                            <span className="flex items-center gap-1 text-green">
                              <span className="h-1.5 w-1.5 rounded-full bg-green" />
                              已导入
                            </span>
                          ) : similar ? (
                            <span
                              title={`技能库已有相似技能「${similar}」，导入会新建一条`}
                              className="rounded-[4px] bg-amber-light px-1.5 py-px text-[11px] font-medium text-amber"
                            >
                              疑似重复
                            </span>
                          ) : techQuestionsLoading[tech.name] ? (
                            <span className="text-blue">生成中…</span>
                          ) : questions?.questions.length ? (
                            <span className="text-muted">已加载</span>
                          ) : (
                            <button
                              onClick={() => handleLoadQuestions(tech.name, tech.category, tech.required_level)}
                              className="rounded-[4px] px-1.5 py-0.5 text-muted hover:bg-[#efefed] hover:text-ink"
                            >
                              出题
                            </button>
                          )}
                        </span>
                      </div>

                      {/* 由易到难的面试题（服务端已按难度排好序） */}
                      {activeTech === tech.name && (
                        <div className="mb-3 ml-6 border-l-2 border-hairline pb-1 pl-3.5 pt-1">
                          {techQuestionsLoading[tech.name] ? (
                            <div className="flex items-center gap-2 rounded-md bg-blue-light px-3 py-2 text-xs text-charcoal">
                              <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-blue" />
                              <span>正在生成由易到难的面试题</span>
                              <span className="ml-auto text-muted">
                                <ElapsedTime startedAt={techQuestionsStartedAt[tech.name] ?? null} prefix="" />
                              </span>
                            </div>
                          ) : techQuestionsErrors[tech.name] ? (
                            <div className="rounded-md bg-red-light/40 px-3 py-2">
                              <p className="mb-2 text-xs text-red">{techQuestionsErrors[tech.name]}</p>
                              <button
                                onClick={() => handleLoadQuestions(tech.name, tech.category, tech.required_level)}
                                className="rounded-md bg-blue px-2.5 py-1 text-xs font-medium text-white hover:bg-blue/90"
                              >
                                重试
                              </button>
                            </div>
                          ) : questions ? (
                            (questions.questions ?? []).length > 0 ? (
                              <div className="space-y-0.5">
                                {questions.questions.map((q, idx) => (
                                  <details key={idx} className="rounded-md">
                                    <summary className="-mx-2 flex cursor-pointer list-none items-start gap-2.5 rounded-md px-2 py-1.5 text-[13px] leading-[1.55] text-charcoal hover:bg-surface">
                                      <span className={`mt-0.5 shrink-0 rounded-[4px] px-1.5 py-px text-[11px] font-medium ${getDifficultyColor(q.difficulty)}`}>
                                        {getDifficultyLabel(q.difficulty)}
                                      </span>
                                      <span>{q.question}</span>
                                    </summary>
                                    <div className="ml-4 mt-1 text-[13px] leading-relaxed text-slate">
                                      {q.answer_hint || "暂无答案"}
                                    </div>
                                  </details>
                                ))}
                              </div>
                            ) : (
                              <p className="text-xs text-muted">没生成出题目，点技术名重试。</p>
                            )
                          ) : null}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="mt-3 text-sm text-muted">配置 DEEPSEEK_API_KEY 后自动分析技术栈</p>
            )}
          </div>

          {/* 右栏：核心要求 + JD 原文 */}
          <div className="min-w-0">
            {analysisResult?.key_requirements && analysisResult.key_requirements.length > 0 && (
              <div>
                <div className="text-sm font-semibold text-ink">核心要求</div>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-[13.5px] leading-[1.8] text-charcoal">
                  {analysisResult.key_requirements.map((req, i) => (
                    <li key={i}>{req}</li>
                  ))}
                </ul>
              </div>
            )}

            <details className="mt-7">
              <summary className="cursor-pointer list-none text-[13px] text-slate hover:text-ink">JD 原文</summary>
              <div className="mt-2 whitespace-pre-line rounded-lg bg-surface px-4 py-3.5 text-[13px] leading-[1.75] text-slate">
                {currentAnalysis.jd_text || "（没有保存原文）"}
              </div>
            </details>
          </div>
        </div>

        {/* 下一步 */}
        {techCount > 0 && (
          <div className="mt-8 flex flex-wrap items-center justify-between gap-3 rounded-lg bg-blue-light px-4 py-3 text-[13.5px] text-charcoal">
            <span>
              <strong className="font-medium text-ink">建议下一步</strong>
              {" —— "}
              {gapCount > 0
                ? `先导入 ${gapCount} 项缺口技术，再去技能库生成知识图谱。`
                : "技术栈已全部导入，去技能库生成知识图谱，把技术栈变成可练的单元。"}
            </span>
            <span className="flex shrink-0 items-center gap-1.5">
              {gapCount > 0 && (
                <button onClick={() => void requestImport(importable)} disabled={importing} className={BTN_PRIMARY}>
                  {importing ? "导入中…" : `导入 ${gapCount} 项`}
                </button>
              )}
              <button onClick={() => navigate("/skills")} className={BTN_SECONDARY}>
                去技能库
              </button>
            </span>
          </div>
        )}
      </div>
    );
  };

  return (
    <div>
      {view === "loading" ? renderWaiting() : view === "input" ? renderInput() : renderResult()}
      <AppTour tourId="jd-result" when={justAnalyzed} />
      {loginDialog}
    </div>
  );
}
