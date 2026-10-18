# resume-app

简历管理 Web 应用，帮助求职者构建、优化和管理简历。

## 核心功能

1. **模板化简历编写** — 3 套简历模板，区块化编辑（8 种区块类型），**区块可上/下移动**（自定义顺序存 `sections.__order`，编辑页 / 预览 / PDF / Word 导出共用同一份顺序；不拖拽 —— 两个小按钮就够），一键导出 PDF / **导出 Word（.docx，方便在 Word 里继续改）**
2. **AI 润色简历** — 接入 DeepSeek API（SSE 流式），语法修正、STAR 法则优化、ATS 关键词增强。**max_tokens 8192 / timeout 120**：`deepseek-v4-flash` 是推理模型，思考也吃 completion 预算，2000 会被思考耗尽 → 正文 0 字（审计日志里 completion 恒 2000、chars 0/4 就是空结果的原因，2026-10-17 修）
3. **JD 分析** — 导入职位描述（文本 / 图片 OCR / BOSS 扩展 / 链接抓取），AI 提取技术栈；技术栈**多选框选 + 「导入选中」批量进技能库**（已导入的按技能库实际列表判定）；点技术名出**由易到难的面试题**（`/api/ai/skill-questions`，按 required_level 定难度上限，结果按技术+等级缓存在 localStorage —— 重进页面不再重调 AI）
4. **PDF 简历导入** — 上传 PDF 文件，AI 自动解析为结构化 sections 数据
5. **技能库管理** — 技能 CRUD、分类筛选、自评熟练度滑块、学习资源和面试题关联。**不允许重复**：`POST /api/skills` 按归一化名（去空白 + 忽略大小写）查重，命中 409（手建 / JD 导入 / 批量导入都走这一个端点，拦一次全覆盖）；批量走 `POST /api/skills/bulk`（已有跳过不报错）。**`proficiency` 可空，`NULL` = 用户没表态（UI 显示「未验证」）**，绝不用 0 或 50 冒充自评；新建表单不预填、不落库，只有用户拖过滑块才算自评。**备注为新建必填**：出题时它是该技能唯一的语境（见 #8），空的备注会让歧义技能名退化成裸名字。**知识图谱 + 学习计划**：AI 生成一次严格树（≤3 层 / 顶层 4-6 个，服务端发号 `1 / 1.2 / 1.2.3`），学习计划 = 把图谱切成单元（每单元带 `node_ids`）；笔记按图谱节点 id 归属（`skill_notes.unit_key`）。**问一问（2026-10-10 取代复盘⑤）**：`POST /api/skills/:id/notes/chat` —— 每单元一条对话（SSE）：开场（`messages: []`）AI 先读一遍笔记做简短点评 + 指不足，之后就是聊天；不判分、不落库，对话只活在内存里。服务端无状态，每轮现拼语境（技能备注 + 这块图谱 + 最新笔记原文）。**卡片正面（⑧收尾）**：覆盖率条 + 状态胶囊四态（未生成图谱 / 大部分未测 / 有缺口 / 状态可信），数字全部来自列表接口的 `graph_summary`（一份来源，前端不另算），覆盖率只数直接证据。**技能工作台（⑦）**：`/skills/:id` —— 分数地图（分数 / 覆盖率双模式）+ 学习单元列表 + 点节点看「这一分怎么算出来的」，单元学习面板在页内；**没有「重新生成图谱」按钮（A5）**：节点 id 是分数落点和笔记归属的锚，重生成会把它们全冲掉
6. **岗位推荐** — **代码编排 workflow（不是 agent）**：简历画像结构化 JSON（目标岗位 + 技能三源合并：技能块 / 项目技术栈 / 技能库；**不看城市与过往职位**）→ 单次 DeepSeek 联网搜索工具调用（多组查询词收 15-20 条候选，只出中国大陆岗位；`job_service.py::search_jobs`）→ 输出解析（`_extract_json_array`，`None`=失败 ≠ 合法 `[]`，这是「失败 vs 真没找到」的钉子）→ **代码闸门**（海外排除 `is_overseas`：纯拉丁城市名 / 海外词表即丢、城市空不猜；`classify_posted_at` 30 天窗口 + 日期真实性校验、归一 url + title/company 双键去重）→ **信封报错**（`{status: ok|empty|error, message, jobs}`，HTTP 恒 200；失败 = 无 key / 网络 / 输出无数组，error 只报错不丢缓存且顺手 prune 超窗行）。首页流动卡片 + 详情弹窗一键匹配分析 + 查看原帖；卡片/弹窗显示 `posted_at`（模型看不到日期写 NULL，保留不猜）。**不做匹配打分**：语义匹配难量化、让 AI 打分也不合适，详情弹窗已有 AI 匹配分析兜底
7. **划词高亮笔记** — 技能库 AI 学习内容划词高亮 + 笔记，localStorage 持久化，复习快速定位要点
8. **面试题库（刷题 + 考试）** — AI 出题（`mode: "practice"` 按技能范围自定义题量 / `mode: "exam"` 固定 10 单选 + 5 多选 + 3 问答），三种题型（single_choice / multi_choice / essay）；选择题直接比对判分、问答题走 AI 评分 + 评语 + 参考答案。考试模式带 **45 分钟倒计时**（`QuizExam.tsx` 的 `EXAM_DURATION = 45 * 60`）、到时自动交卷；答题记录列表 + 单场次详情回看。技能库详情内可查该技能的关联题目（`GET /api/questions?skill_id=`）。**出题的技能语境只取技能备注**（`quiz.py` 的 `_skill_context`）：出题时把勾选技能的备注拼进 prompt 并在 system 要求先读备注定技术再出题 —— 只传名字时歧义名（如 `harness`）会被 AI 按字面联想成别的技术。**不带 `category`**：它是自由分类、新建表单默认值是「前端」，实测 12 条里 5 条是错误默认值，当判据会把 AI 带偏。**PDF 导出**（`QuizPDF.tsx` + `pdfService.exportQuestionsToPDF`）已覆盖 `REQUIREMENTS_v2.md` §2.7 的全部 5 个场景：刷题页 / 考试页两份考前空白卷、考后含答案卷（结果页 / 答题记录详情，`showAnswers`）、技能复习卷（技能库「AI 生成题目」区）、**JD 复习卷（JD 详情「JD 专属题」区）**。**JD 关联出题**：刷题页「关联 JD（选填）」选中后出题带 `jd_analysis_id`，题目落库后 JD 详情页「JD 专属题」按它筛出来（`/quiz?jd=` 反向入口）。**单元级出题挂节点**（⑥）：请求带 `skill_id + node_ids` → 服务端从图谱取块进 prompt → 每题带 `node_id` 落库（`questions.node_id`，编的 id 清空）= 分数落回图谱的挂点
9. **模拟面试对话** — 按目标岗位 + JD 上下文开启 AI 面试官，SSE 流式提问与追问，逐题实时评分（X/10）+ 评语，**难度自适应升降级**，结束后生成综合评价；支持语音作答（`VoiceRecorder.tsx`，浏览器 SpeechRecognition）
10. **BOSS 直聘集成** — `frontend/boss-extension/` Chrome 扩展（manifest v3）采集职位页 → `POST /api/jd/from-boss` 落库；另有 `GET /api/jd/by-url` + `/by-url/summary` 按链接抓取 JD
11. **费曼教学 · 数字学生** — 你给 AI 讲课，AI 批判式听讲。五级理解状态机（混沌/字面/关联/重构/辩证），等级有界升降（+1/-1、禁跳级），徽章挂气泡旁；**讲错自动降级 + 温和纠正（correction 动作）**，L3 广度追问 ×2、L5 深度追问 ×2 预算控制；薄弱点累计进 PPT 报告；SSE 流式对话（max_tokens 4096）+ 报告生成（python-pptx 下载）。**聊天状态按房间隔离**（Zustand `rooms: Record<id, RoomState>`），不同房间的流式/消息互不干扰。**问题跟踪**：房间内手动记录教学缺陷/卡点，AI 讲错/讲含糊只在回复里提示、绝不自动建项；某轮 AI 零卡点自动解决未解决项（非破坏式，可重开），列表页「有未解决问题」presence 标记。**等级 = 知识点覆盖度（D12）**：点单 = 技能图谱顶层节点，建房间时冻结（`knowledge_points`），每轮 AI 报累计讲对的点（`covered_points`，编的 id 一律清掉），`level_from_coverage` 分档（0→L1 / <50%→L2 / <80%→L3 / <100%→L4 / 100%→L5，阈值只在 `_COVERAGE_BANDS`）——**覆盖集合没涨的轮次等级原地不动**（根治「每说一句就升一级」），涨了才走禁跳级；没图谱的房间（点单空）走旧的 AI 提级路径，零破坏。前端顶部「知识覆盖 k/n」条（✓ 实线蓝 / ○ 虚线灰）即是正反馈，未覆盖点进 PPT 薄弱点页。SQLite 连接启用 `PRAGMA foreign_keys=ON` 保证级联删除生效
12. **多 Agent 评审管线** — 3 个教学生成函数（`explain_topic` / `generate_skill_questions`（2026-10-14 前叫 `generate_learning_guide`，产出学习路径那版已瘦身成「由易到难的面试题」）/ `generate_learning_plan`）生成内容先经**资深讲师**（内容质量）+ **模拟用户**（用户适配度）双 agent 评审，不合格则反馈增量注入重新生成（棘轮回滚，上下文不丢）；评审只输出 JSON 反馈、绝不自己生成；无 key / 解析失败一律放行。**复习板块已全量删除**（后端 `/cornell-review`、`/review-questions` 路由 + 前端 AI 批改/复习按钮 + Ebbinghaus 记忆曲线），保留康奈尔记笔记本体
13. **AI 审计日志 + 防提示词注入** — 单点补丁包装 `client.chat.completions.create`（`_get_client` 内 `_patch_audit`，幂等，覆盖全部调用点含 feynman）：每次 AI 调用一行 JSON 落 `backend/logs/ai_audit.log`（RotatingFileHandler 5MB×3，字段：feature/status/injection/token 用量/耗时/生成内容全文，流式 usage 取最后 chunk、取不到按 4 字符/token 估算）。**落盘前脱敏**（`sanitize_log`，2026-10-18）：email / 手机号 / 身份证 / `sk-` key / Bearer / `api_key=` 掩码后再写，`chars` 仍按原文长度算；人名等自由文本不做正则猜测。安全分两层（参考 DeepSeek-Harness 指令/数据分离）：L1 防注入声明 + user 内容 `<user_input>` 定界符包裹；L2 注入模式正则检测（忽略指令/system prompt/角色扮演/DAN mode）命中 → 日志标记 `injection=1`。job_service 的 httpx 直连单独加声明 + 打点。审计失败只吞掉不影响主流程。**feature 标签取调用方函数名，要跳过 `Agent.call` 这层共同帧**（不跳的话图谱/计划/讲解/复盘全记成 `call`，等于没打标签）。`duration_ms` 单位就是毫秒（2026-10-03 修：`audit()` 里曾对已是毫秒的值又乘 1000，日志里 13 秒的调用记成 13125000；所有调用方传的都是 `(monotonic()-start)*1000`，已随 TC-AUDIT 的单位断言钉住）
14. **AI 服务配置** — **已回退（2026-10-14，commit `ed25756`，可 cherry-pick）**：用户自填 key 的设置页整套下掉（页面 / 导航 ⚙ / `app_settings` 表 / `GET|PUT /api/settings`），回到 .env 供 key。**模型名唯一来源仍是 `settings.deepseek_model`**（19 处写死 2026-10-13 已收敛，这次没跟着回退；search.js 的 `WEBSEARCH_MODEL` 同源）。已知锁定：岗位推荐 / 资源联网搜索走 DeepSeek 专属 `/anthropic` 端点，换非 DeepSeek 服务时降级（岗位推荐走 error 信封明确报错，不再是静默空列表）
15. **首访引导（一次性聚光灯导览）** — driver.js（~5KB 零依赖），`core/services/onboarding.ts` 的 `TOURS` 注册表一份导览一个 id；「看过」标记按 id + 用户隔离（`onboarding__tour__{id}__u{userId}`，见 #17），旧单键 `onboarding__tour_seen` 只读、只当 welcome 看过并迁移（老用户不重弹落地页）。**welcome**：落地页 `/resumes` 自动弹一次，5 步（2026-10-14 起，「未配 key 去设置」那步随设置页一起删）：无锚点欢迎步（居中）→ JD 分析 → 技能库 → 题库 → 收尾在「新建简历」按钮。**jd-result（2026-10-15）**：JD 分析出结果后弹一次，4 步（批量导入技能库 → 点技术名出面试题 → JD 专属题 → 分析历史）—— 触发挂 JDAnalysis 的 `justAnalyzed` 开关（这次真的分析成功且非降级壳才算），历史切换 / 深链展示 / 降级都不弹。走完 / 跳过 / Esc / 切页都算看过，之后永不再弹（**没有问号重开入口**）。**锚点走 `data-tour` 属性**（按名字引用，认锚点不认文案 —— 改界面文字不会让导览指错）；锚点没渲染出来就跳过该步，宁缺勿指错
16. **用户账号系统（2026-10-18）** — 邮箱 + 密码 + **邀请码注册**（`INVITE_CODES` 逗号分隔，空 = 注册关闭）。**会话走 HttpOnly Cookie**（`rp_session`，SameSite=Lax，30 天；库里 `auth_sessions` 只存 token 的 sha256）—— 同源 SSE / 上传 / 裸 fetch 都自动带 Cookie，前端不用逐个加头；密码 stdlib `hashlib.scrypt`（未知邮箱也跑 dummy hash 防时序探测）。**数据隔离**：8 张根表加 `user_id`（resumes / jd_analyses / skills / jobs / questions / quiz_sessions / mock_interviews / feynman_topics），子表通过父记录继承；按 id 取改删统一 `owned_or_404`（404 不泄露存在性），列表/刷新显式按 user 过滤，**岗位刷新只删本人的缓存**；技能同名查重按用户。**首个注册用户接管全部存量行**（注册事务内 `WHERE user_id IS NULL`）。**CSRF**：SameSite=Lax + 状态变更请求 Origin/Host 校验。**限流**：登录 10 次/分、注册 5 次/分（单进程内存，`ponytail:` 标注）。**BOSS 扩展**：`EXTENSION_TOKEN` 共享密钥只对 `/api/jd/from-boss`、`/by-url/summary` 生效（扩展拿不到 HttpOnly Cookie），落到首个用户。前端 `/login` 在 Layout 外，其余路由包进 `ProtectedLayout`；业务 401 → `auth:unauthorized` → 清 store + 回登录页。**SMTP（2026-10-18）**：stdlib smtplib + `asyncio.to_thread`（不加依赖），`SMTP_HOST` 空 = 邮件功能关闭；**邮箱验证不挡登录**（邀请码阶段），未验证只在 Layout 顶部横幅提示；`auth_tokens` 存 token 的 sha256、一次性（验证 24h / 重置 1h），重置密码后踢掉该用户全部会话并顺带标记邮箱已验证；忘记密码对未知邮箱回同一句防枚举；前端 `/verify-email`、`/forgot-password`、`/reset-password` 三条公开路由。**AI 结果缓存与学习数据也上服务端（2026-10-18）**：`ai_cache`（讲解 / 线索 / 关键词 / JD 面试题，按用户隔离，前端 `localCache` 已改成异步服务端真源）、`skills.completed_units`（步骤勾选，unit_key 与笔记同一个锚）、`skill_notes.sticky`（漂浮便签，与 Cornell 同条不同字段）；问一问对话按用户存 localStorage（`chat_rooms__u{id}`，关掉再开不重跑开场）。
17. **技能初测** — 一键摸底：技能卡片 / 工作台点「初测」→ `POST /api/quiz/assessment` **逐单元出题**（12 题 = 8 单选 + 4 多选；单元 = 图谱顶层节点，服务端把每题 `node_id` 盖成单元 id）→ 结果页「单元分」表（只统计本场作答，未测为 null）+ 本场答对率 + 回工作台。**不加表不加列**：技能归属从题目 `skill_ids[0]` 反推，单元分在 `GET /api/quiz/sessions/:id` 时用 `scoring.compute_scores` 现算。无图谱 409（不自动生成，A5）；全部单元 0 题 503 且不落库；某单元 0 题照常建场、该单元显示未测。随时可重测，历史 = `mode="assessment"` 的答题场次。**口径**：结果页只看本场，工作台/技能卡累计全部历史证据（更深子节点证据会覆盖顶层初测证据）

## 端口配置

| 服务 | 端口 | 命令 |
|---|---|---|
| 后端 FastAPI | **8001** | 在 `backend/` 目录下 `uvicorn app.main:app --port 8001 --reload`（main.py 用 `from app.config import`，须以 backend/ 为根启动） |
| 前端 Vite proxy | → `:8001` | `frontend/vite.config.ts` proxy target |
| 前端 Vite dev | **5173** | `npx vite --port 5173` |

**约束**：改后端端口须同步更新 `frontend/vite.config.ts` proxy target 和 `backend/app/main.py` CORS allow_origins。后端实际运行在 8001，前端 proxy 到 8001。

**坑：Windows 下 uvicorn `--reload` 的 WatchFiles 会静默失效**（2026-10-10 实测：reload 过一次之后就不再响应文件改动，进程继续供旧代码、日志里连 Reloading 都不再出现）。改完后端代码后拿 `curl :8001/openapi.json` 对一下路由对不上就重启，别信 reload。同理前端 5173 可能被孤儿 vite 占着 —— 新起的实例会落到 5174（proxy 目标不受影响，CORS 两个都放行）。

## 技术栈

| 层 | 技术 | 说明 |
|---|---|---|
| 前端 | React 19 + Vite 6 + Tailwind CSS v4 | SPA，react-router-dom v7；**路由级 `lazy` + Suspense**（TD-7：主 bundle 2.2MB → 270KB，PDF 1.47MB 等重依赖随页面按需拉） |
| 后端 | Python 3.11 + FastAPI 0.115 + SQLAlchemy 2.0 | REST API，异步引擎 |
| AI | DeepSeek API（OpenAI SDK） | 润色 SSE 流式 + 非流式分析 |
| PDF | @react-pdf/renderer v4 | A4 简历 + 试题导出。**必须走 `NotoSansSC` 字体**，见下方「PDF 中文字体」 |
| Word | docx v9 | 简历导出 `.docx`（`core/services/docxService.ts`）。**动态 import，独立 chunk（391KB），只点导出时才拉**，不进主 bundle |
| 状态管理 | Zustand v5 | 零 DOM 依赖 |
| 数据库 | SQLite + aiosqlite | 异步，无需额外部署 |
| 测试 | pytest + httpx + vitest + Playwright | 后端 267 / 前端 138 / E2E 14 |

## 架构

### 整体架构

```
┌─────────────────────────────────────────────────────────────────────┐
│                           React 前端 (SPA)                          │
│                                                                     │
│  ┌─ App.tsx (路由入口, 17 条) ─────────────────────────────────┐  │
│  │                                                               │  │
│  │  /            ─→ redirect /resumes                            │  │
│  │  /login       ─→ Login        (Layout 外，未登录唯一入口)     │  │
│  │  /resumes     ─→ ResumeList   ─→ ResumeEditor                │  │
│  │  /resumes/:id ─→ ResumeEditor  (编辑 / AI 润色 / 预览 / JD)   │  │
│  │  /jd          ─→ JDAnalysis    (文本 / 图片 OCR 双输入)       │  │
│  │  /skills      ─→ SkillLibrary                                │  │
│  │  /skills/:id  ─→ SkillWorkbench (分数地图 + 学习单元 + 面板)  │  │
│  │  /mock-interview      ─→ MockInterviewList                   │  │
│  │  /mock-interview/:id  ─→ MockInterview                       │  │
│  │  /quiz                ─→ QuizList      (刷题 / 考试双模式)    │  │
│  │  /quiz/session/:id    ─→ QuizSession                         │  │
│  │  /quiz/exam/:id       ─→ QuizExam      (45 分钟倒计时)        │  │
│  │  /quiz/records        ─→ QuizRecords                         │  │
│  │  /quiz/records/:id    ─→ QuizRecordDetail                    │  │
│  │  /feynman     ─→ FeynmanRoomList ─→ FeynmanRoom              │  │
│  │                                                               │  │
│  └───────────────────────────────────────────────────────────────┘  │
│                                                                     │
│  ┌─ Layout (导航栏：简历管理 / JD 分析 / 面试题库 /               ┐  │
│  │           模拟面试 / 技能库；费曼复习入口见技能库页头；        │  │
│  │           右上角无入口 —— key 走 .env（设置页 2026-10-14 下掉）  │  │
│  └───────────────────────────────────────────────────────────────┘  │
│                                                                     │
│  ┌─ core/ (纯逻辑层) ──────────┐   ┌─ web/ (UI 层) ────────────┐  │
│  │  api/    ← HttpClient 接口  │   │  components/ (24 个)      │  │
│  │  models/ ← TypeScript 类型  │   │   Layout / SectionForm     │  │
│  │  stores/ ← Zustand 状态     │   │   ResumePDF / QuizPDF      │  │
│  │  services/ ← 业务逻辑       │   │   JobRecommend / JobDetail │  │
│  └─────────────────────────────┘   │   LearningPanel / Floating │  │
│                                    │   HighlightableMarkdown    │  │
│                                    │   QuestionCard / VoiceRecorder│
│                                    │   AIErrorBox / ConfirmDialog│
│                                    │   AnimatedNumber / LoadingDots│
│                                    │   EmptyIcons / LevelBadge  │  │
│                                    │   KnowledgeGraph / ScoreMap│  │
│                                    │   SkillStatusChip / AppTour │  │
│                                    │  pages/ (14 个)            │  │
│                                    │   ResumeList / ResumeEditor│
│                                    │   JDAnalysis / SkillLibrary│
│                                    │   SkillWorkbench           │  │
│                                    │   MockInterviewList / MockInterview│
│                                    │   QuizList / QuizSession   │  │
│                                    │   QuizExam / QuizRecords   │  │
│                                    │   QuizRecordDetail         │  │
│                                    │   FeynmanRoomList / FeynmanRoom│
│                                    └─────────────────────────────┘  │
└─────────────────────────┬───────────────────────────────────────────┘
                          │ REST API (proxy /api → :8001)
┌─────────────────────────▼───────────────────────────────────────────┐
│                      FastAPI 后端                                   │
│                                                                     │
│  ┌─ main.py (FastAPI app, CORS, 路由挂载) ──────────────────────┐  │
│  │  lifespan: init_db → yield                                    │  │
│  │  挂载 11 个 router (共 82 个 endpoint):                       │  │
│  │    /health            → health.py                             │  │
│  │    /api/auth          → auth.py (register / login / logout / me)│  │
│  │    /api/resumes       → resumes.py  (CRUD + PDF import)       │  │
│  │    /api/templates     → templates.py (list / detail)          │  │
│  │    /api/jd            → jd_analysis.py (analyze + CRUD +      │  │
│  │                         analyze-image + from-boss + by-url)   │  │
│  │    /api/skills        → skills.py (CRUD + bulk 导入 +          │  │
│  │                         resources + Q&A + learning-plan +     │  │
│  │                         notes / graph / chat)                 │  │
│  │    /api/ai            → ai.py (polish / polish/stream /       │  │
│  │                         explain-topic / cornell /             │  │
│  │                         skill-questions)                      │  │
│  │    /api/jobs          → jobs.py (联网搜索 refresh + list)      │  │
│  │    /api                → quiz.py (questions + quiz sessions)   │  │
│  │    /api/mock-interview → mock_interview.py (start/answer/end)  │  │
│  │    /api/feynman       → feynman.py (五级教学房间 + SSE + PPT)  │  │
│  └───────────────────────────────────────────────────────────────┘  │
│                                                                     │
│  ┌─ models/ (16 张表) ─────────┐   ┌─ schemas/ (7 个模块) ─────┐  │
│  │  User / AuthSession         │   │                            │  │
│  │  Resume                     │   │  resume / template         │  │
│  │  ResumeTemplate             │   │  jd / skill / job          │  │
│  │  JDAnalysis                 │   │  quiz / feynman            │  │
│  │  Skill / LearningResource   │   │                            │  │
│  │  InterviewQuestion / Job    │   │  (mock_interview 复用      │  │
│  │  Question / QuizSession     │   │   quiz/feynman schema)     │  │
│  │  QuizAnswer                 │   │                            │  │
│  │  MockInterview / Message    │   │                            │  │
│  │  Feynman{Topics,Messages,   │   │                            │  │
│  │          Problems}          │   │                            │  │
│  └─────────────────────────────┘   └────────────────────────────┘  │
│  ┌─ services/ ─────────────────────────────────────────────────┐  │
│  │  ai_service.py: polish / analyze_jd / generate_skill_questions│  │
│  │                 / parse_resume_from_text / explain_topic /   │  │
│  │                 generate_quiz_questions / cornell_prompts /  │  │
│  │                 OCR + 多 Agent 评审管线                       │  │
│  │  job_service.py: 岗位推荐 workflow（画像/过滤/信封）     │  │
│  │  feynman.py: 五级状态机 + 定级 + SSE + python-pptx 报告       │  │
│  │  scoring.py: 分数落回图谱节点（自下而上，跨来源不平均）       │  │
│  │  audit.py: AI 审计日志 + L1/L2 防注入（单点补丁包装）         │  │
│  └─────────────────────────────────────────────────────────────┘  │
│  ┌─ database/ ────────────────────────────────┐  ┌─ config.py ─┐  │
│  │  connection.py: engine / session / init_db │  │  Settings   │  │
│  └─────────────────────────────────────────────┘  └────────────┘  │
│  ┌─ seed.py ───────────────────────────────────────────────────┐  │
│  │  3 套模板：经典专业 / 现代简洁 / 创意设计                     │  │
│  └─────────────────────────────────────────────────────────────┘  │
│                                                                     │
│  ┌──────────────────────────────────────────────────────────────┐  │
│  │                  SQLite 数据库 (resume_app.db)                │  │
│  │  resumes | templates | jd_analyses | skills | jobs |         │  │
│  │  learning_resources | interview_questions | questions |      │  │
│  │  skill_notes | quiz_sessions | quiz_answers |                │  │
│  │  mock_interviews | mock_interview_messages |                 │  │
│  │  feynman_topics | feynman_messages | feynman_problems        │  │
│  └──────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────┘
```

### 前端 core/ui 分层

```
frontend/
├── core/                     ← 纯逻辑层，零 DOM 依赖，可跨平台复用
│   ├── api/
│   │   ├── types.ts          ← HttpClient 接口 (get/post/put/del)
│   │   └── client.ts         ← FetchHttpClient 实现
│   ├── models/
│   │   ├── resume.ts         ← Resume / ResumeCreate / ResumeUpdate
│   │   ├── section.ts        ← 8 种区块类型 + 表单配置 + 工具函数
│   │   ├── template.ts       ← ResumeTemplate / TemplateSection
│   │   ├── skill.ts          ← Skill / LearningResource / InterviewQuestion
│   │   ├── jd.ts             ← JDAnalysis / TechStackItem / GapAnalysis
│   │   ├── job.ts            ← Job / JobRefreshResult（信封）
│   │   ├── feynman.ts        ← 费曼房间 / 消息 / 问题
│   │   ├── quiz.ts           ← Question / QuizSession / GenerateRequest
│   │   └── mockInterview.ts  ← MockInterview 会话与消息
│   ├── stores/               ← 8 个 Zustand store
│   │   ├── authStore.ts      ← 登录态 user / fetchMe / login / register / logout
│   │   ├── resumeStore.ts    ← resumes CRUD + templates
│   │   ├── skillStore.ts     ← skills + jd + resources + Q&A + learningPlan
│   │   ├── jobStore.ts       ← jobs 缓存 + 刷新 + 过期判断
│   │   ├── feynmanStore.ts   ← 房间隔离 (rooms: Record<id, RoomState>)
│   │   ├── quizStore.ts      ← 题目生成 / 场次 / 交卷 / 记录 / 初测建场
│   │   ├── chatStore.ts      ← 问一问房隔离 (rooms: Record<key, RoomState>，key=`{skillId}__{unitKey}`)
│   │   └── interviewStore.ts ← 模拟面试会话 / 流式作答
│   └── services/
│       ├── resumeService.ts  ← 区块排序/完成度/gap分析/文本转换/旧格式迁移；
│       │                        区块自定义顺序存在 `sections.__order`（保留键，见 SECTION_ORDER_KEY）
│       ├── pdfService.ts     ← @react-pdf/renderer 生成 + 下载（简历 + 试题）；CJK 字体注册在此
│       ├── highlights.ts     ← 划词高亮纯函数 + localStorage 持久化
│       ├── localCache.ts     ← AI 结果的 localStorage 缓存信封（{value, cached_at}），
│       │                        LearningPanel 与 JD 两页共用 questionsCacheKey
│       └── docxService.ts    ← 简历导出 Word：区块→通用块（resumeToDocBlocks，可单测）→ docx 段落
│
├── web/                      ← Web UI 层 (React 组件)
│   ├── components/           ← 25 个
│   │   ├── ProtectedLayout.tsx ← 鉴权路由壳（fetchMe → LoadingDots / Navigate /login / Layout）
│   │   ├── Layout.tsx        ← 导航栏 (5 个入口；费曼复习入口在技能库页头；右上邮箱 + 退出登录)
│   │   ├── SectionForm.tsx   ← 通用表单：single/array 模式 + 6 种 field type
│   │   ├── ResumePDF.tsx     ← @react-pdf renderer 组件（简历）
│   │   ├── QuizPDF.tsx       ← @react-pdf renderer 组件（试题，showAnswers 控制含不含答案）
│   │   ├── JobRecommend.tsx  ← 首页岗位推荐流动卡片（信封 error/notice 槽）
│   │   ├── JobDetailModal.tsx ← 岗位详情 + 匹配度分析 + 查看原帖
│   │   ├── HighlightableMarkdown.tsx ← 划词高亮（渲染后 DOM 注入 <mark>）
│   │   ├── LearningPanel.tsx ← 技能学习面板（多 topic 并发加载）
│   │   ├── FloatingNote.tsx  ← 划词笔记浮层
│   │   ├── QuestionCard.tsx  ← 三种题型渲染（刷题/考试/回顾共用）
│   │   ├── AssessmentUnits.tsx ← 初测单元分表（未测 = 虚线，不显示 0）
│   │   ├── VoiceRecorder.tsx ← 模拟面试语音作答（SpeechRecognition）
│   │   ├── AIErrorBox.tsx    ← AI 降级错误态 + 重试
│   │   ├── ConfirmDialog.tsx / AnimatedNumber.tsx / LoadingDots.tsx
│   │   ├── EmptyIcons.tsx    ← 4 个空状态图标
│   │   ├── LevelBadge.tsx    ← 费曼五级徽章
│   │   ├── KnowledgeGraph.tsx ← 知识图谱网状图（SVG 径向布局，零依赖，layout() 可单测）
│   │   ├── ScoreMap.tsx      ← 分数地图（缩进树，底色=分数档 t0-t4；`mode` 切分数/覆盖率）
│   │   ├── SkillStatusChip.tsx ← 四态状态胶囊（未生成图谱/大部分未测/有缺口/状态可信）
│   │   └── ElapsedTime.tsx   ← 等待计时器（锚请求发出时刻，每秒自刷「已等待 × 秒」）
│   ├── pages/                ← 15 个
│   │   ├── Login.tsx         ← 登录 / 注册（邀请码）切换，成功回 location.state.from
│   │   ├── ResumeList.tsx / ResumeEditor.tsx (3 tab)
│   │   ├── JDAnalysis.tsx    ← 文本 / 图片 OCR 双输入 + 技术栈（多选批量导入技能库 +
│   │   │                       点技术名出「由易到难的面试题」，走 localCache 缓存）+「JD 专属题」
│   │   ├── SkillLibrary.tsx  ← 技能卡片网格 + 分类 + 展开详情（资源/面试题/关联题目）
│   │   │                       卡片正面：覆盖率条 + 状态胶囊 + 「打开工作台」；展开面板是网格内
│   │   │                       被点卡片后面的 col-span-full 兄弟节点，网格需 grid-flow-row-dense
│   │   ├── SkillWorkbench.tsx ← 技能工作台 /skills/:id（分数地图 + 学习单元列表 + 页内学习面板；A5 无重生成图谱）
│   │   ├── MockInterviewList.tsx / MockInterview.tsx
│   │   ├── QuizList.tsx / QuizSession.tsx / QuizExam.tsx
│   │   ├── QuizRecords.tsx / QuizRecordDetail.tsx
│   │   └── FeynmanRoomList.tsx / FeynmanRoom.tsx
│   └── hooks/
│       ├── useEntrance.ts    ← 入场动画
│       └── useHighlights.ts  ← 划词高亮状态 + localStorage 持久化
│
├── boss-extension/           ← BOSS 直聘 Chrome 扩展 (manifest v3)
│   └── background.js / content.js / popup.{html,js} / styles.css
│
├── src/
│   ├── App.tsx               ← 路由配置 (BrowserRouter, 17 条；/login 在 Layout 外)
│   ├── main.tsx              ← 入口
│   └── index.css             ← Tailwind v4 全局样式
│
├── tests/                    ← 单元测试 (vitest, 19 个文件 / 138 用例)
│   ├── api_client.test.ts / models.test.ts
│   ├── resume_service.test.ts / docx_service.test.ts
│   ├── resume_store.test.ts / skill_store.test.ts
│   ├── job_store.test.ts / feynman_store.test.ts
│   ├── chat_store.test.ts / highlights.test.ts
│   ├── knowledge_graph.test.ts / score_map.test.ts
│   ├── elapsed_time.test.ts / onboarding.test.ts
│   └── local_cache.test.ts
│
└── e2e/                      ← 端到端测试 (Playwright, 5 spec / 12 test)
    ├── navigation.spec.ts    ← ⚠️ 名为 all pages，实际只覆盖 3 页
    ├── resume.spec.ts
    ├── skills.spec.ts
    ├── jd-analysis.spec.ts
    └── onboarding.spec.ts
```

### API 路由总览

**59 条路径 / 82 个 endpoint**（以实跑 `/openapi.json` 为准）。除 `/health` 与 `/api/auth/*` 外，全部要求登录（`rp_session` Cookie；`/api/jd/from-boss`、`/api/jd/by-url/summary` 额外接受 `X-Extension-Token`）。

```
GET    /health                          → 健康检查（公开）

# 账号（公开；业务 router 在 main.py 统一挂 get_current_user 依赖）
POST   /api/auth/register               → 邀请码注册（201 + Set-Cookie；首个用户接管存量数据）
POST   /api/auth/login                  → 登录（200 + Set-Cookie；错邮箱/错密码同文案 401）
POST   /api/auth/logout                 → 登出（204，删会话 + 清 Cookie）
GET    /api/auth/me                     → 当前用户（含 email_verified；无 Cookie 401）
POST   /api/auth/verify-email           → 邮箱验证 token 换已验证（204；一次性）
POST   /api/auth/resend-verification    → 重发验证信（已登录；3 次/10 分钟；没配 SMTP 503）
POST   /api/auth/forgot-password        → 忘记密码（未知邮箱也回同一句 200 防枚举）
POST   /api/auth/reset-password         → 重置密码（204；踢掉该用户全部会话）

# 简历
POST   /api/resumes                     → 创建简历
POST   /api/resumes/import-pdf          → PDF 导入 + AI 解析（⚠️ 硬编码 template_id=1）
GET    /api/resumes                     → 列表
GET    /api/resumes/:id                 → 详情
PUT    /api/resumes/:id                 → 更新
DELETE /api/resumes/:id                 → 删除

# 模板
GET    /api/templates                   → 列表
GET    /api/templates/:id               → 详情

# JD 分析
POST   /api/jd/analyze                  → AI 分析 + 自动导入技能
POST   /api/jd/analyze-image            → 图片 JD → OCR → 走 analyze_jd（10MB 上限硬编码）
GET    /api/jd/analyses                 → 分析列表 (?resume_id=)
GET    /api/jd/analyses/:id             → 分析详情
PUT    /api/jd/analyses/:id             → 更新（⚠️ title 字段无对应列，静默失效）
DELETE /api/jd/analyses/:id             → 删除
POST   /api/jd/from-boss                → BOSS 扩展采集落库
GET    /api/jd/by-url                   → 按链接抓取 JD
GET    /api/jd/by-url/summary           → 按链接抓取摘要

# 技能库
POST   /api/skills                      → 创建技能（按归一化名查重，同名 409）
POST   /api/skills/bulk                 → 批量导入（JD 技术栈多选）：已有的跳过不报错，回 {created, skipped}
GET    /api/skills                      → 列表 (?category=)，每条带 graph_summary 聚合摘要
                                            （卡片正面 4.1 的数字来源；覆盖率的分子只数**直接证据** `own`，
                                              父节点的分是子节点算上来的、不算被测过）
PUT    /api/skills/:id                  → 更新
DELETE /api/skills/:id                  → 删除
GET    /api/skills/:id/graph            → 读取知识图谱 + scores（每个节点的掌握分，GET 现算
                                            不落库；未测 null，见 services/scoring.py）
POST   /api/skills/:id/graph            → AI 生成并保存知识图谱（技能级，生成一次）
GET    /api/skills/:id/learning-plan    → 读取学习计划
POST   /api/skills/:id/learning-plan    → 生成学习计划（把图谱切分成学习单元；
                                            无图谱 409，走多 Agent 评审）
                                            新增 GET/POST /api/skills/:id/graph → 知识图谱
                                            （原 /proficiency-from-steps 已删除，见「自评 NULL 化」）
GET    /api/skills/:id/resources        → 学习资源列表
POST   /api/skills/:id/resources        → 添加资源
PUT    /api/skills/:id/resources/:rid   → 更新资源
DELETE /api/skills/:id/resources/:rid   → 删除资源
GET    /api/skills/:id/notes            → 笔记列表（Cornell 原文，按 unit_key=图谱节点 id 归属）
PUT    /api/skills/:id/notes            → 覆盖某块内容的笔记（自动保存，无提交按钮）
POST   /api/skills/:id/notes/chat       → 问一问（2026-10-10 取代复盘⑤）：每单元一条对话（SSE），
                                            messages: [] = 开场（先读一遍笔记，轻点评 + 指不足）
                                            不判分、不落库；语境每轮现拼（技能备注 + 这块图谱 + 最新笔记）
GET    /api/skills/:id/progress         → 学习步骤完成勾选（{completed_units: [unit_key]}）
PUT    /api/skills/:id/progress         → 勾选 / 取消 {unit_key, completed}，返回完整列表
GET    /api/skills/:id/questions        → 面试题列表
POST   /api/skills/:id/questions        → 添加面试题
PUT    /api/skills/:id/questions/:qid   → 更新面试题
DELETE /api/skills/:id/questions/:qid   → 删除面试题

# AI
POST   /api/ai/polish                   → 全文润色
POST   /api/ai/polish/stream            → 流式润色 (SSE)
POST   /api/ai/explain-topic            → 知识点讲解 / 单元概述（`node_ids` → 服务端从技能图谱取
                                            那块当内容边界，块外不展开；不报 id 退回自由发挥）
POST   /api/ai/cornell-prompts          → 康奈尔笔记线索提示
POST   /api/ai/skill-questions          → 技能面试题（JD 页点技术名 / 缺失技能那块点开用）：
                                            按 required_level 定难度上限，6-8 题按 easy→medium→hard
                                            排序返回 {questions:[{question,difficulty,answer_hint}]}；
                                            走多 Agent 评审管线（2026-10-14 前是 learning-guide，产出学习路径）
GET    /api/ai/cache?key=               → AI 结果缓存读取（按用户；{value: str|null}）
PUT    /api/ai/cache                    → 写缓存 {key, value}（204；value >200KB 413）
DELETE /api/ai/cache?key=               → 删缓存（204）

# 岗位推荐
GET    /api/jobs                        → 岗位推荐缓存列表（裸列表，含 posted_at）
POST   /api/jobs/refresh                → 简历画像 → 一次联网搜索 → 代码校验/去重 → 信封
                                          {status: ok|empty|error, message, jobs}（HTTP 恒 200）

# 面试题库（quiz.py，挂在 /api 根上）
POST   /api/questions/generate          → AI 出题（mode=practice 自定义题量 / mode=exam 固定 10+5+3）
                                            带 jd_analysis_id 时服务端把它**解成文本**（岗位 + 技术栈 +
                                            JD 原文截断 1200 字）进 prompt —— 只传 id 等于没传（#10）
GET    /api/questions                   → 题目列表 (?skill_id= &jd_analysis_id= &type=)
GET    /api/questions/:id               → 题目详情
DELETE /api/questions/:id               → 删除题目
POST   /api/quiz/assessment             → 技能初测一键建场：逐图谱顶层单元出 12 题（8 单选 + 4 多选），
                                            node_id 盖成单元 id；无图谱 409，全降级 503 不落库
POST   /api/quiz/sessions               → 创建答题场次
GET    /api/quiz/sessions               → 答题记录列表 (?mode= &status=)
GET    /api/quiz/sessions/:id           → 场次详情（含题目 + 作答 + 判分；assessment 另有
                                            skill_id / skill_name / unit_scores —— 只算本场）
DELETE /api/quiz/sessions/:id           → 删除场次（级联删除作答记录）
POST   /api/quiz/sessions/:id/submit    → 交卷（选择题直接比对，问答题 AI 评分）

# 模拟面试
POST   /api/mock-interview/start        → 开启面试（岗位 + JD 上下文）
POST   /api/mock-interview/:id/answer   → 作答，SSE 流式返回评分 + 评语 + 自适应难度
GET    /api/mock-interview/list         → 面试历史列表
GET    /api/mock-interview/:id          → 面试详情 + 消息
DELETE /api/mock-interview/:id          → 删除面试记录
POST   /api/mock-interview/:id/end      → 结束并生成综合评价

# 费曼教学 · 数字学生
POST   /api/feynman/topics              → 从技能库创建学习房间
GET    /api/feynman/topics              → 房间列表（含等级徽章/预算）
GET    /api/feynman/topics/:id          → 房间详情 + 消息
POST   /api/feynman/topics/:id/message  → 发讲解，SSE 流式返回 {level, content}（零卡点轮自动解决未解决问题；
                                            有图谱房间等级由覆盖度算，覆盖没涨的轮次等级不动）
POST   /api/feynman/topics/:id/report   → 生成 PPT 学习报告（python-pptx）
DELETE /api/feynman/topics/:id          → 删除房间
POST   /api/feynman/topics/:id/problems         → 手动添加问题（open）
PUT    /api/feynman/topics/:id/problems/:pid    → 标记解决 / 重开 {status}
```

> `# 设置（AI 服务配置）` 那 3 条 2026-10-14 已删（`ed25756`，可 cherry-pick 回）—— key 走 .env。

### 数据流

```
┌─ 用户输入 ──────────────────────────────────────────────────┐
│  PDF上传 → PDF解析 → AI 解析文本 → 结构化 sections → 保存  │
│  JD粘贴 → AI 分析 → tech_stack + analysis → 自动导入技能库  │
│  编辑区块 → SectionForm → Zustand Store → API → SQLite     │
│  AI润色 → POST /api/ai/polish/stream → SSE → 实时渲染       │
│  岗位推荐 → 画像 JSON → POST /api/jobs/refresh → 单次联网搜索 │
│            联网搜索 → 解析 JSON → 代码闸门(30 天窗口/去重) →   │
│            信封(ok|empty|error) → 缓存 → 卡片 → 详情弹窗      │
│  JD图片 → POST /api/jd/analyze-image → OCR → analyze_jd      │
│  BOSS扩展 → content.js 采集 → POST /api/jd/from-boss          │
│  刷题/考试 → POST /api/questions/generate → 作答 →           │
│            POST /api/quiz/sessions → POST /:id/submit →      │
│            选择题直接比对 / 问答题 AI 评分 → 记录页回看       │
│  关联 JD 出题 → 题目落 jd_analysis_id → JD 详情「JD 专属题」  │
│            → 导出 JD 复习卷（/quiz?jd= 反向入口）             │
│  技能初测 → POST /api/quiz/assessment → 逐单元 12 题 → 交卷  │
│            → 本场单元分（图谱顶层节点）→ 回工作台            │
│  模拟面试 → POST /api/mock-interview/start → 逐题 SSE 作答 →  │
│            POST /:id/end → 综合评价                          │
└─────────────────────────────────────────────────────────────┘
```

## 数据库表结构

> **8 张根表带 `user_id`**（nullable, index）：`resumes` / `jd_analyses` / `skills` / `jobs` / `questions` / `quiz_sessions` / `mock_interviews` / `feynman_topics`。子表通过父记录继承归属；`templates` 全局共享。按 id 取改删一律 `owned_or_404`（跨用户 404，不泄露存在性），列表显式按 user 过滤。

| 表 | 字段 | 说明 |
|---|---|---|
| **users** | id, email(unique, index), password_hash, email_verified_at(nullable), created_at | 邮箱 + 密码（scrypt）。**首个注册用户接管账号系统上线前的存量行**（`user_id IS NULL`）。`email_verified` 是模型 property（`email_verified_at is not None`），不落库 |
| **auth_sessions** | id, user_id(index), token_hash(unique, index), expires_at, created_at | 服务端会话；库里只存 token 的 sha256，Cookie 是 `rp_session`（HttpOnly / SameSite=Lax / 30 天）。不建外键（SQLite ALTER 补不了，本阶段不做删号） |
| **auth_tokens** | id, user_id(index), kind(verify/reset, index), token_hash(unique, index), expires_at, used_at(nullable), created_at | 邮箱验证 / 重置密码的一次性 token（同样只存 sha256）。同用户同 kind 只留最新一条；验证 24h / 重置 1h |
| **resumes** | id, title, template_id, sections(JSON), target_company, target_position, created_at, updated_at, user_id | 简历主体。`sections` 里的 **`__order` 是保留键**（不是区块类型）：用户上/下移区块后的自定义顺序；后端把它当不透明 JSON 原样存取，只有前端 `resumeService.ts` 解释它 |
| **templates** | id, name, description, structure(JSON), is_default, created_at | 3 套种子模板 |
| **jd_analyses** | id, company, position, jd_text, tech_stack(JSON), analysis_result(JSON), resume_id(FK), created_at | JD 分析记录 |
| **skills** | id, name, category, proficiency(0-100, **nullable; NULL=未验证**), source, notes, learned_at, created_at, learning_plan, knowledge_graph(JSON, **nullable; NULL=未生成图谱**), completed_units(JSON 数组文本, nullable) | 技能库。`has_graph` 是模型上的 property，只暴露布尔不给树。**`learning_plan` 由图谱切分得出**（steps 带 `node_ids` 指向顶层节点，每节点恰好被覆盖一次），无图谱时 `POST /learning-plan` 返回 409。**分数不落库**：`GET /graph` 时用 `services/scoring.py` 从答题记录现算（`scores: {节点id: {score, answered, own}}`，未测 null；`answered` 含子树、`own` 只数直接证据 —— **覆盖率用 own**）。列表接口再聚合一层 `graph_summary`（覆盖率/知识点数/层数/单元数/最低块）给卡片正面。`completed_units` = 学习步骤勾选状态（`unit_key` 数组，与笔记同一个锚） |
| **learning_resources** | id, skill_id(FK), title, url, type, completed | 学习资源 |
| **interview_questions** | id, skill_id(FK), question, answer, difficulty | 面试题 |
| **skill_notes** | id, skill_id(FK, CASCADE), unit_key, cornell(JSON 文本), sticky(文本, 默认空), updated_at | Cornell 笔记原文 + 漂浮便签。`unit_key` = 图谱节点 id 逗号连接（`"4,5"` 是了解档合并的单元），老计划退回 `"step{n}"` —— **不用步骤号**：重新切分会让旧笔记静默错位。同 (skill_id, unit_key) 只有一条，PUT 覆盖；请求里只传一个字段时服务端保留另一个 |
| **ai_cache** | id, user_id(index), cache_key, value, updated_at | AI 结果缓存（讲解 / 线索 / 关键词 / JD 面试题），(user_id, cache_key) 唯一。前端 `core/services/localCache.ts` 已改成异步读它，localStorage 里的老键直接作废（AI 产物重生成即可） |
| **jobs** | id, title, company, city, salary, experience, education, jd, url, posted_at(String(10), **nullable; NULL=日期未知**), created_at | 岗位推荐缓存（DeepSeek 联网搜索 + 代码校验）。`posted_at` 只在能解析出真实日期时写；30 天窗口靠它筛，日期未知的行用 `created_at` 当代理 |
| **questions** | id, type(single_choice/multi_choice/essay), question_text, options(JSON), correct_answer, skill_ids(JSON), node_id(图谱节点 id，空=不计分), jd_analysis_id(FK, SET NULL), created_at | AI 生成的题目。**`skill_ids` 是数字 JSON 数组（`[1, 2]`，不带引号）**，按技能筛题用 `Question.skill_id_list`（Python 过滤）—— SQL `LIKE '%"1"%'` 永远匹配不到，曾经就这么写的、静默返回空 |
| **quiz_sessions** | id, mode(practice/exam), question_ids(JSON), status(in_progress/completed), score, total_questions, correct_count, started_at, completed_at | 答题场次 |
| **quiz_answers** | id, session_id(FK, CASCADE), question_id(FK, CASCADE), user_answer, is_correct(问答题为 null), ai_score(0-100), ai_feedback, ai_reference, answered_at | 逐题作答与判分 |
| **mock_interviews** | id, jd_analysis_id(FK), position, company, status(in_progress/completed), interview_type(comprehensive/algorithm/system_design/behavioral), difficulty_level(junior/mid/senior), overall_feedback(JSON), summary_score, started_at, completed_at | 模拟面试会话 |
| **mock_interview_messages** | id, interview_id(FK, CASCADE), role(ai/user), content, question_type(opening/interview/followup/feedback/closing), metadata_json(逐题评分/评语), created_at | 面试对话消息 |
| **feynman_topics** | id, skill_id(FK), name, level(1-5), status, breadth_left(2), depth_left(2), learning_summary(JSON), weak_points(JSON), knowledge_points(JSON), covered_points(JSON), created_at, updated_at | 费曼教学房间（每主题一个）。`knowledge_points` = `[{id,title}]` 点单（建房间时从技能图谱顶层节点冻结，空 = 没图谱走旧判级）、`covered_points` = 累计讲对的点 id（等级由它算，D12） |
| **feynman_messages** | id, topic_id(FK), role, content, level(AI消息带), action, created_at | 费曼教学对话消息 |
| **feynman_problems** | id, topic_id(FK, CASCADE), content, source(默认 manual), status(open/resolved), created_at, resolved_at(nullable) | 费曼问题跟踪（仅手动添加，AI 只在回复提示） |

## 设计原则

1. **core/ui 分离** — 业务逻辑与 UI 解耦，core 层零 DOM 依赖，预留移植接口
2. **API 客户端接口化** — `interface HttpClient` (get/post/put/del) 可替换适配器（fetch/axios）
3. **状态管理独立** — Zustand 纯逻辑无 UI 依赖，Store 只暴露 async action
4. **表单通用化** — `SectionForm.tsx` 统一处理 8 种区块类型，single/array 双模式，6 种 field type
5. **AI fallback 降级** — DeepSeek API 不可用时返回默认数据，不阻断核心流程
6. **SSE 流式体验** — AI 润色使用 Server-Sent Events 逐 token 渲染，支持 AbortController 取消
7. **PDF 导入 → AI 解析** — 上传 PDF 后 AI 自动提取结构化 sections，支持旧格式自动迁移
8. **多 Agent 评审** — 教学生成先经资深讲师（内容质量）+ 模拟用户（适配度）独立评审，评审只出 JSON 反馈、生成始终由原生成器执行；反馈增量注入（上下文不丢），棘轮回滚保证只变好不变差，失败放行不阻断主流程
9. **代码能判的不问 AI** — 图谱的树容量约束、学习计划对图谱的覆盖完整度都是**代码可判定**的，用 for 循环校验 + 带着问题重试一次，不烧评审 agent 去查（评审 agent 留给判不了的：讲解写得好不好）

## PDF 中文字体（踩过的坑，别再踩）

`@react-pdf/renderer` 默认字体 `Helvetica` 是单字节 WinAnsi 标准字体，**没有中文字形，也不嵌入字体**。写中文时 pdfkit 会把码点截断成低字节：

```
"中文测试" → 实际画出 "-‡KÕ"    // 中 U+4E2D → 0x2D '-'，文 U+6587 → 0x87，…
```

不会报错、不会警告 —— 导出的 PDF 看起来"生成成功"，只有中文全是乱码（ASCII 的邮箱、日期、英文技能名正常，所以很容易漏看）。**2026-09-19 之前所有简历导出都是这个状态。**

修法（已在 `core/services/pdfService.ts` 落地，两个 PDF 共用）：

```ts
Font.register({
  family: "NotoSansSC",
  fonts: [
    { src: "/fonts/NotoSansSC-Regular.woff", fontWeight: 400 },
    { src: "/fonts/NotoSansSC-Bold.woff", fontWeight: 700 },
  ],
});
```

- 字体在 `frontend/public/fonts/`（约 1.5MB × 2），导出时才拉取，不进 JS bundle；Docker 下由 nginx 提供
- 所有 `StyleSheet` 的 `fontFamily` 必须写 `"NotoSansSC"`，不要用 `Helvetica`
- **字形覆盖有限**：用的是 fontsource 的 `chinese-simplified` 子集（8248 字形），`✓` `✗` `√` `○` `●` `→` 等符号**不在其中**（`hasGlyphForCodePoint` 为 false，渲染成空白）。已在用的安全符号只有 `×` `÷` `—` `·`。要加符号先用 fontkit 验一下：

```js
// NODE_PATH=frontend/node_modules node -e "…"
require("fontkit").openSync("frontend/public/fonts/NotoSansSC-Regular.woff").hasGlyphForCodePoint(0x2713)
```

## Karpathy 编码规则

基于 Andrej Karpathy 的 AI 编程行为准则，约束 AI 助手的编码行为。

### 1. 先思考再编码（Think Before Coding）

- **明确陈述假设** — 不确定时提问，不猜测
- **呈现多重解读** — 遇到歧义时不默选一种
- **该反驳时反驳** — 有更简单方案时直言
- **困惑时停下来** — 识别不清晰的点，请求澄清

### 2. 简洁至上（Simplicity First）

- 不做需求之外的功能
- 不为一次性使用场景建抽象
- 不搞没要求的"灵活可配置"
- 不为不可能发生的场景写错误处理
- 200 行能改成 50 行就改

**检验标准**：资深工程师会觉得这过于复杂吗？如果是，简化。

### 3. 精准手术（Surgical Changes）

- 不改动无关代码、注释、格式
- 不重构没坏的东西
- 匹配现有代码风格，不坚持个人偏好
- 发现无关的死代码只提一句，不删
- 只清理自己的改动产生的未用导入/变量/函数

### 4. 目标驱动（Goal-Driven Execution）

- "添加验证" → 转化为"先写一个针对非法输入的失败测试，再让它通过"
- 多步任务：每步陈述简要计划并附加验证标准
- 不告诉 AI"怎么做"，给它"成功的标准"，让它迭代直到达成

### 5. 可扩展优先（No Hardcoding）

需求会变。判断一段代码好坏，不看它现在能不能跑，看**要改的时候得动几处**。

- **会变的值不许散落** — 阈值、档位、来源、优先级、比例、题型，集中成一处常量或表，改的时候只改那一处。同一个数出现在两个文件里，早晚只改一边（这个项目已在端口、字体、`proficiency` 默认值上各吃过一次）
- **会变的行为要留接缝** — 新增一种证据来源 / 题型 / 档位，应该是「加一个分支、加一个函数」，而不是重写调用链。拿不准就问：下一个同类东西进来时，我改的是哪里？
- **可扩展 ≠ 过度设计** — 留缝的对象是**能预见的下一件事**（题库还会有新题型、分数还会有新来源），不是凭空想象的未来。预见不到的就地写死，写死比抽象错了好
- **不许两处各写一份规则** — 同一约定（如前后端共用的 `unit_key`）要么共享来源，要么在注释里写明「另一份在 X，改一边就得改另一边」
- **接口参数留余地** — 需要「一个值」的地方，先想清楚将来会不会要「一组值」。取单个 id 还是 id 列表，事后改是破坏性变更

## UI 设计规范

采用 **Airtable DESIGN.md** 风格（详见 DESIGN.md），通过 `npx getdesign@latest add airtable` 安装。

### 核心设计语言

- **白底黑字**：干净简约
- **蓝色主调**：blue `#1456f0` 作为主品牌色
- **全扁平化**：卡片用 `border` 替代阴影
- **全 pill 按钮**：所有按钮 `rounded-full`
- **数据表格**：类 Airtable 的表格组件用于技能库展示
- **品牌名**：Resume **Pro**

### CSS Token 体系（Tailwind v4 `@theme`）

| 组 | Tokens |
|---|---|
| Surface | canvas `#ffffff`, surface `#f7f8fa`, hairline `#e2e8f0` |
| Text | ink `#0a0a0a`, charcoal `#222222`, slate `#475569`, muted `#94a3b8` |
| Brand | blue `#1456f0`, blue-light `#dbeafe`, green `#059669`, amber `#d97706` |

### 组件规则

| 组件 | 样式 |
|---|---|
| 主按钮 | `bg-blue text-white rounded-full px-5 py-2 font-semibold text-sm` |
| 次按钮 | `bg-transparent text-ink border border-hairline rounded-full px-5 py-2` |
| 卡片 | `bg-canvas rounded-xl border border-hairline p-6` |
| 特色卡片 | `bg-blue text-white rounded-[32px] p-8` |
| 输入框 | `bg-canvas border border-hairline rounded-lg px-3 py-2` |
| 表格 | `border border-hairline rounded-lg overflow-hidden` |
| Tab 切换 | `bg-surface rounded-full p-1`，选中态 `bg-canvas shadow-sm` |

## 测试体系

详见 `tests/TEST_PLAN.md`。当前 **419 tests**（后端 267 + 前端 138 + E2E 14 ✅）。

**覆盖盲区**：见 `问题单.xlsx` 的 COV-x 行（原列在这里的 6 条已迁走，补上后记得改状态）。

### 运行命令

```bash
# 后端（项目根目录，需先激活 venv）
cd backend && source venv/Scripts/activate && python -m pytest tests/ -v

# 前端单元（frontend/）
cd frontend && npx vitest run

# 前端 E2E（需先启动前后端）
cd frontend && npm run test:e2e          # headless
cd frontend && npm run test:e2e:ui       # 有头
```

### 测试层级

| 层 | 策略 |
|---|---|
| P0 冒烟 | 核心 API、简历 CRUD、模板加载、Store 基础 |
| P1 回归 | 边界条件、loading 状态、级联操作、编码兼容 |
| P2 边界 | 特殊字符、大文本、空状态、旧格式迁移 |

### 测试数据清理

E2E 测试中创建的 mock 数据（简历、技能等）必须在测试结束后立即删除。Playwright 的 `worker` 配置为 `1`，测试按顺序串行执行，每个测试用例必须：

- **创建的数据由同一用例自行删除**（`add` 测试必须在 `after` 或末尾调用 `delete`）
- 用例之间互不依赖，不共享测试数据
- 避免使用 `test.describe` 级别的共享常量，每个用例独立生成带时间戳的名称
- 如果测试失败导致清理未执行，手动通过应用界面或 API 清理残留数据
- **删完只断言「卡片不见了」不算删掉**：`not.toBeVisible()` 在元素刚 detach 的瞬间就通过，用例随即结束，在途的 DELETE 被掐断 —— 数据留在库里，而 `forget()` 已经把 afterEach 兜底摘掉了。必须 `page.waitForResponse(...)` 等 DELETE 返回并 `expect(status).toBe(204)`（实测漏过 3 条：技能 2 + 简历 1）
- **别跟 React 的渲染抢跑**：自评滑块那条用例 `fill("73")` 后立刻 `dispatchEvent("mouseup")` 会跑在**旧闭包**上（`commit` 捕获的 `val` 还是 null，直接 return）→ PUT 压根不发 → `waitForResponse` 超时（实测偶发 flaky）。中间要插一个可见状态断言（`toContainText("73%")`）确认 React 已提交这次渲染

```bash
# 手动清理残留测试数据
curl -s http://localhost:8001/api/skills | python -c "import json,sys; [print(s['id'],s['name']) for s in json.load(sys.stdin) if 'E2E' in s['name']]"
curl -s http://localhost:8001/api/resumes | python -c "import json,sys; [print(r['id'],r['title']) for r in json.load(sys.stdin) if 'E2E' in r['title']]"
```

## 开发工作流

1. **读架构** — 定位需求关联的模块和影响范围
2. **输出测试用例** — 先写测试文档，不写实现
3. **实现代码** — 确保测试从红变绿
4. **重启验证** — 重启 dev server，确认功能可用
5. **记载归档** — 更新 CLAUDE.md + TEST_PLAN.md；问题单状态 / commit_id 回填进 `问题单.xlsx`（`python issues.py update <编号> ...`）

## 状态

- **当前阶段**：Phase 9 已完成，进入**收尾/加固期**（修 bug + 补测试 + 清死代码）
- **开发模式**：TDD
- **上次开发讨论**：2026-10-18（用户账号系统落地：邮箱+密码+邀请码注册 / HttpOnly 会话 / 8 张根表 user_id 隔离 / 首用户接管存量）
- **技能模块设计纪要**：`design/2026-10-03 技能模块设计纪要.md`（分数机制定稿 / 页面架构 / 16 条遗留 / 9 步实施顺序，**①②③④⑥⑦⑧ 已完成**；⑤ 笔记复盘于 2026-10-10 被「问一问」取代；⑨ 仪表盘待做）
- **技能模块待决策清单**：`design/2026-10-03 技能模块待决策清单.md`（D1–D15 + A1–A8；**D1 / D9 / D12 已落地，D8 前提有误已更正**）
- **问一问与等待感知会议记录**：`design/2026-10-10 问一问与等待感知 会议记录.md`（问一问定稿 / 删复盘端点 / 状态流取消改真实计时器；**等待计时器 ✅ / 问一问 ✅（复盘端点全家已删；题库的 grade_essay_answer 是另一条线，不受影响）**）
- **上线决策与技能初测**：`design/2026-10-18 上线决策与技能初测.md`（公网/账号/付费/埋点/日志脱敏等 9 条决策 + 初测单元定义、逐单元出题、本场 vs 工作台口径）
- **用户账号系统**：`design/2026-10-18 用户账号系统.md`（决策表 / 会话与隔离边界 / 首用户接管 / 扩展 token / 部署 env / 已知限制）
- **上次代码审计**：2026-09-19

### 完成状态

| 模块 | 进度 | 测试 |
|------|------|------|
| **后端 API** | 100% | 267/267 ✅ |
| **前端 core 层** | 100% | 138/138 ✅ |
| **前端 UI 层** | 100% | — |
| **E2E 测试** | 部分 | 14/14 ✅（导航覆盖 6 页：简历 / JD / 技能库 / 费曼 / 题库 / 模拟面试 + 登录/注册/登出） |
| **用户账号系统** | 100%（公网基础） | TC-AUTH-001..015 + TC-USER-001..015 ✅（无找回密码 / 邮箱验证） |
| **部署 (Docker)** | 100% | — |
| **BOSS 直聘集成** | 100% | — |
| **模拟面试对话** | 100% 功能 | 6 个 endpoint 全测 ✅（TC-MI-001..010，AI 全 mock） |
| **面试题库（刷题+考试）** | 功能完成（PDF 导出 5/5 场景 + JD 关联出题 + 场次删除） | generate（含 JD 语境，TC-JD-009）/ questions 列表 / submit 由 TC-SCORE 系列覆盖；sessions CRUD + 删除级联由 TC-SESSION 系列覆盖 |
| **岗位推荐** | 100%（代码编排 workflow + 信封报错） | 17 后端 + 10 前端 ✅ |
| **费曼教学** | 100% | 44/44 ✅ |
| **技能初测** | 100% | 12 后端 + 2 前端 ✅ |

### 已知未完成 / 已知缺陷

> **问题单已迁到仓库根的 `问题单.xlsx`**（`issues.py` 读写）—— 每行的字段：编号 / 模块 / 问题 / 原因 / 发现时间 / 修复时间 / commit_id / 是否测试 / 状态 / 备注。
> 本文件原来散在各节的历史缺陷（#1–#28）、功能缺口（GAP-x）、技术债（TD-x）、测试覆盖盲区（COV-x）、安全项（SEC-x，详情仍在 `SECURITY.md`）全部搬进去了，这里不再重复维护 —— 改状态改 Excel，别再往本节加行。

```bash
python issues.py list                                 # 全部（按编号）
python issues.py list --status 待处理                  # 只看没修的
python issues.py add --module 技能库 --problem "..."   # 新问题
python issues.py update 25 --status 已修复 --commit 1c42309 --fixed 2026-10-14 --tested 是
```

> openpyxl 只装在本地 venv（跑 `backend/venv/Scripts/python issues.py`），**不进 requirements.txt**（生产运行时不需要）。
> Excel 由脚本读写；手工在 Excel 里改格式无妨，脚本以行/列为准。


**📦 localStorage → 服务端迁移（2026-10-03 定 · ✅ 2026-10-18 全部落地）**

学习数据散在浏览器 localStorage 是早期图快的产物，挡住的是**三件事背后的同一件事**：

| 被挡住的功能 | 为什么被挡 | 现在 |
|---|---|---|
| 问一问（原笔记复盘/「判卷」，见下） | AI 要读笔记原文，服务端拿不到 | ✅ 通了（`skill_notes` + `POST /notes/chat`） |
| 用户自输入知识点的语境拼接 | 笔记/边界不在服务端，prompt 拼不出上下文 | ⬜ 该功能本身还没做（见下「更正」） |
| 技能仪表盘的证据聚合 | 笔记是最弱、但唯一免费的一条证据 | 🚧 表已就位，等 ⑥ |

**2026-10-18 收尾：服务端现在是这些数据的真源**

| 数据 | 落点 | 说明 |
|---|---|---|
| Cornell 笔记 | `skill_notes.cornell` | 2026-10-10 已搬 |
| 漂浮便签 | `skill_notes.sticky` | 与 Cornell 同一条记录的不同字段，PUT 只传一个字段时保留另一个 |
| 学习步骤勾选 | `skills.completed_units` | `unit_key` 数组，和笔记同一个锚；老 `learning_completed_*` 认领一次后删键 |
| AI 讲解 / 线索提示 / 关键词 / JD 面试题 | `ai_cache` | 前端 `localCache` 改异步服务端真源；localStorage 老键直接作废（AI 重生成即可） |
| 问一问对话 | localStorage `chat_rooms__u{userId}` | 明确留浏览器：不判分、不落库（结论 27）；关掉再开按用户读回，不再重跑开场 |
| 漂浮便签位置 / active_topic / 划词高亮 | localStorage | 纯 UI 状态 / 不在范围 |

> ⚠️ **更正**：本节原先写「必需：`explain_topics__`（用户自输入知识点）」，是把它当成了用户输入。它一直是 AI 输出。D8「用户自输入知识点」讲的**是一个还没做的功能**（没有任何 UI 能让用户输入知识点），不是待迁移的数据。别照 D8 去加 `user_topics` 列。

**笔记的归属键是图谱节点 id，不是步骤号**（待决策 D9）：`skill_notes.unit_key` 存 `"4,5"`（了解档一个单元合并多个顶层节点）或 `"2"`；老计划没有 `node_ids` 时退回 `"step{n}"`。步骤号会随重新切分（换 `required_level`）指向别的内容，旧笔记就静默错位了；图谱生成一次后不再重生成（A5），节点 id 才是稳定锚。前端 `core/models/skill.ts::unitKeyOf` 与后端 `unit_key` 是**同一个约定，改一边就得改另一边**。

**老笔记不丢**：面板打开时若服务端还没有这条，就把浏览器里 `cornell__{skillId}__step{n}` 的旧笔记认领上来推一次，之后归服务端管。

**明确不做：向量数据库。** 单用户 / 13 技能 / 几十条笔记的量级，SQLite FTS5 或直接 `LIKE` 够用；上下文拼接要的是按 `skill_id` / `unit_key` 取**结构化字段**，不是语义检索。等真出现「跨技能找相关笔记」的查询需求再议。

**约束**：不要造「上下文管理系统」抽象 —— 照 `backend/app/api/quiz.py::_skill_context()` 的做法按需拼字符串。

**✅ 笔记「AI 判卷」→ 问一问（2026-10-10 落地）**

定位不是判分，是**让 AI 看你的答案、理解你的思路、指出思维模式上的不足**。（2026-10-03 记的前提是「改名 + 换输出结构」，2026-10-10 会议把方案升级成对话形态：开场即复盘的轻量版 —— 轻点评 + 指不足、禁小作文，之后的自由追问就是「下一步方向」说的第二轮。）

产出喂给仪表盘时属于 `AI 判定`（0.8）而非 `客观判分`（1.0）；因为线索问题没有标准答案，`reference_answer` 在笔记场景为空，是 AI 自产自销。

**下一步方向（用户 2026-10-08 定）**：复盘之后**接着追问** —— 「哪里可以改进、哪里没说到的」由 AI 指出，「我不懂的先问我」由用户发起，讨论落在同一块笔记的语境里。也就是原 D8「用户自输入知识点」不再单独做，用户自提问 = 复盘对话的第二轮（详见 `design/2026-10-03 技能模块待决策清单.md` D8 的 2026-10-08 补记）。**复盘的「不判卷、不落库」定位不变**。

### 开发历程

| 阶段 | 任务 | 状态 |
|------|------|------|
| **Phase 1** | ResumeEditor / SkillLibrary / JDAnalysis | ✅ |
| **Phase 2** | AI 润色流式集成 + PDF 导出 | ✅ |
| **Phase 3** | Docker 部署 + 资源/面试题 CRUD + E2E 测试 | ✅ |
| **Phase 4** | BOSS直聘集成（Chrome 扩展） | ✅ |
| **Phase 5** | 模拟面试对话（AI 面试官 + SSE 流式 + 综合评价） | ✅ |
| **Phase 6** | 岗位推荐（DeepSeek 联网搜索 + 首页流动卡片 + 详情匹配闭环） | ✅ |
| **Phase 7** | 划词高亮笔记（技能库 AI 内容划词高亮 + 笔记 + localStorage 持久化） | ✅ |
| **Phase 8** | 费曼教学 · 数字学生（五级理解状态机 + SSE 流式对话 + 提问预算 + PPT 报告） | ✅ |
| **Phase 9** | 多 Agent 评审管线（讲师+模拟用户双评审 + 棘轮重试，覆盖 3 个教学函数）+ 全量删除复习板块 | ✅ |
| **Phase 10** | 面试题库（AI 出题 + 刷题/考试双模式 + 45 分钟倒计时 + AI 判卷 + 答题记录）· JD 图片 OCR · JD by-url / from-boss | ✅ |
| **Phase 11** | 收尾加固：修 5 个静默失败 bug ✅ + 面试题 PDF 导出 ✅（5/5 ✅）+ 清死代码/技术债 ✅ + 技能模块 ⑦⑧ 收尾（工作台 + 卡片正面聚合）✅ + JD↔题打通 ✅ + 费曼判级改覆盖度（D12）✅ + 等待感知计时器（ElapsedTime）✅ + 问一问（笔记复盘 → 每单元对话，复盘端点全家已删）✅ + 简历区块上/下移（`sections.__order`）✅ + AI 服务设置页 ✅ → **2026-10-14 整套下掉**（回到 .env 供 key，单 commit 可 cherry-pick）✅ + 首访聚光灯导览（driver.js 一次性；data-tour 锚点；无 checklist / 无问号重开）✅ + 11 条问题单（模板切换 / 添加区块展开 / Edge 断点 lg→md / PDF 日期归一 / JD 出题+缓存 / JD 多选导入 / 工作台返回 / 技能去重 / 单元内容可收起+改名查漏补缺）✅ + 岗位推荐重做成代码编排 workflow（画像 JSON / 单次搜索 / 30 天窗口 + 日期校验 / 信封报错；修 StrictMode 双跑）✅ + 问题单迁 `问题单.xlsx`（带 commit_id / 是否测试 / 原因 / 时间）✅ + JD 分析成功后的结果页引导（导览注册表 / 标记按 id 隔离 / 旧键迁移）✅ + 答题场次删除（GAP-1）+ sessions CRUD 测试（COV-1）✅ + 补 mock-interview 6 端点 + AI 润色/康奈尔端点测试（COV-2 / COV-3）✅ + interviewStore 单测 + 导航 E2E 扩到 6 页（COV-4 / COV-6）✅ + 路由级懒加载（TD-7，主 bundle 2.2MB → 270KB）✅ + 技能初测（逐单元 12 题 + 场次单元分 + 两处入口；TC-ASSESS 12 / TC-STORE-QUIZ 2）✅ + 上线方向拍板归档（公网 / 账号 / 付费后续 / 埋点 / 日志脱敏，`design/2026-10-18`）✅ + AI 审计日志脱敏（邮箱/手机/身份证/key/Bearer，TC-AUDIT-007）✅ + 用户账号系统（邮箱+密码+邀请码注册；HttpOnly 服务端会话；8 张根表 user_id 隔离 + 首用户接管存量；TC-AUTH 15 / TC-USER 15 / TC-STORE-AUTH 3 / E2E auth）✅ | 🚧 进行中 |

### 文件清单

**后端 (10 个核心文件)**
- `backend/app/main.py` — FastAPI 入口，**11 个 router 挂载**
- `backend/app/api/` — **11 个路由模块** (auth/health/resumes/templates/jd_analysis/skills/ai/jobs/quiz/mock_interview/feynman)
- `backend/app/models/` — **16 张 SQLAlchemy 表** (user 2 张/resume/template/jd_analysis/skill 4 张/job/quiz 3 张/mock_interview 2 张/feynman 3 张)
- `backend/app/schemas/` — 7 个 Pydantic schema 模块
- `backend/app/services/ai_service.py` — DeepSeek API (润色/分析/出题/面试/讲解/OCR) + 多 Agent 评审管线（Agent 基类 + 资深讲师/模拟用户评审 + review_pipeline 棘轮循环）
- `backend/app/services/job_service.py` — 岗位推荐 workflow（画像结构化 / 单次联网搜索（web_search_20250305）/ 日期校验 / 去重 / JobSearchError 信封）
- `backend/app/services/feynman.py` — 费曼教学核心（五级状态机 + 定级评估 + SSE 流式 + python-pptx 报告）
- `backend/app/services/scoring.py` — 分数落回图谱节点（纯函数：叶=证据平均 / 父=有分子节点平均 / 跨来源取最深不平均）
- `backend/app/services/audit.py` — AI 审计日志 + 防注入（L1 声明/定界符 + L2 注入检测，单点补丁配套）
- `backend/app/database/connection.py` — SQLite + async engine + session
- `backend/app/seed.py` — 3 套模板种子数据
- `backend/app/config.py` — Settings (DB/DeepSeek/CORS)

**前端 core 层 (15 个核心文件)**
- `frontend/core/api/` — HttpClient 接口 + FetchHttpClient 实现
- `frontend/core/models/` — 9 个模块 (resume/section/template/skill/jd/job/feynman/quiz/mockInterview)
- `frontend/core/stores/` — **8 个 Zustand store** (authStore / resumeStore / skillStore / jobStore / feynmanStore / quizStore / chatStore / interviewStore)
- `frontend/core/services/` — 6 个服务 (resumeService / pdfService / docxService / highlights / onboarding / localCache)

**前端 UI 层 (40 个核心文件)**
- `frontend/web/components/` — **25 个** (ProtectedLayout / Layout / SectionForm / ResumePDF / QuizPDF / JobRecommend / JobDetailModal / HighlightableMarkdown / LearningPanel / FloatingNote / QuestionCard / AssessmentUnits / VoiceRecorder / AIErrorBox / ConfirmDialog / AnimatedNumber / LoadingDots / EmptyIcons / LevelBadge / KnowledgeGraph / ScoreMap / SkillStatusChip / ElapsedTime / AppTour / MarkdownContent)
- `frontend/web/pages/` — **15 个** (Login / ResumeList / ResumeEditor / JDAnalysis / SkillLibrary / SkillWorkbench / MockInterviewList / MockInterview / QuizList / QuizSession / QuizExam / QuizRecords / QuizRecordDetail / FeynmanRoomList / FeynmanRoom)
- `frontend/web/hooks/` — useEntrance / useHighlights
- `frontend/boss-extension/` — BOSS 直聘 Chrome 扩展 (manifest v3)
- `frontend/src/` — App.tsx (路由, 17 条) / main.tsx (入口；监听 `auth:unauthorized` → 回登录页)

**测试**
- `backend/tests/` — conftest + 21 个测试模块 (health/resumes/templates/skills/jd_analysis/jobs/feynman/feynman_problems/review_pipeline/ai_audit/knowledge_graph/scoring/quiz_sessions/assessment/mock_interview/ai_endpoints/auth（TC-AUTH）/user_isolation（TC-USER）/email_auth（TC-EMAIL）/user_storage（TC-STORE-USER）/test_skill_chat 的 TC-CHAT / TC-PLAN 系列)
- `frontend/tests/` — 19 个 vitest 测试文件 (api_client/models/resume_service/resume_store/skill_store/job_store/feynman_store/chat_store/chat_persist/quiz_store/interview_store/auth_store/local_cache/highlights/knowledge_graph/score_map/elapsed_time/docx_service/onboarding)
- `frontend/e2e/` — 6 个 Playwright 规范 (14 个 test；`fixtures.ts` 自动登录 + 独立 e2e.db)

## Docker 部署

```bash
# 1. 确保后端 .env 文件存在
cp .env.example backend/.env

# 2. 构建并启动
docker compose up -d

# 3. 访问
# http://localhost

# 4. 查看日志
docker compose logs -f

# 5. 停止
docker compose down
```

| 文件 | 用途 |
|------|------|
| `docker-compose.yml` | 编排 backend + frontend 两个容器 |
| `backend/Dockerfile` | Python 3.11-slim + uvicorn |
| `frontend/Dockerfile` | 多阶段构建：Node 20 build → Nginx alpine |
| `frontend/nginx.conf` | SPA fallback + `/api` 代理到 backend |
| `.env.example` | 环境变量模板 |

**构建提速（2026-10-13）**：两个 Dockerfile 的依赖安装都走国内镜像（npm → `registry.npmmirror.com` / pip → 清华 TUNA）+ BuildKit cache mount（`--mount=type=cache`，依赖层失效时从本机缓存复用下载，不重下）。装依赖那层只在 `package*.json` / `requirements.txt` 变化时才重跑 —— 改源码只重跑 `COPY . .` + build（前提：`COPY package*.json` 在 `RUN npm ci` 之前，见该文件注释）。**别在服务器上跑 `docker builder prune` / `docker system prune -a`**，会把构建缓存清光 → 下次全量重下（一次 20+ 分钟）。

## 识图能力

你的底层模型（当前为 deepseek-v4-flash）**不具备原生识图能力**。遇到图片时，不要用 Read 工具看图片，改用 `vision.js`：

```
vision "<图片路径>" "用中文描述这张图片"     # 本地图片
vision --url "<链接>" "用中文描述这张图片"   # 网络图片
vision-paste "用中文描述这张图片"            # 剪贴板图片 (Win+Shift+S截图后)
```

### 触发场景

- 用户分享图片路径（本地或网络 URL）
- 消息中出现 `[Unsupported Image]` 或 "Saved attachments:" 并列出图片
- 用户要求分析、描述、识别图片内容
- 出现 `[Unsupported Image]` 时，让用户截图后运行 `vision-paste`

### 配置说明

- API Key 和模型配置在项目根目录 `.env` 文件中：
  - `DASHSCOPE_API_KEY` — 阿里云百炼 API Key
  - `VISION_MODEL` — 视觉模型名（当前为 `qwen3.5-omni-plus`）
- 全局 `vision` 命令在 `~/.claude/skills/vision/` 目录下
- 识图服务走阿里云百炼（dashscope），OpenAI 兼容格式
