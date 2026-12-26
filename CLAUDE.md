# resume-app

简历管理 Web 应用，帮助求职者构建、优化和管理简历。

**当前阶段**：Phase 12 已完成，处于收尾 / 加固期（修 bug + 补测试 + 清死代码），开发模式 TDD。

**记录放哪里**：变更时间线、完成状态、开发历程、未完成清单、历史决策与设计文档索引都在 `design/2026-11-26 项目变更与决策归档.md`；缺陷 / 技术债 / 覆盖盲区在仓库根 `问题单.xlsx`；测试用例在 `tests/TEST_PLAN.md`。**不要把这些记录写回 CLAUDE.md。**

## 模块与现行行为

1. **简历** — 3 套模板；8 种区块化编辑，区块可上/下移动（自定义顺序存 `sections.__order`，编辑 / 预览 / PDF / Word 共用一份顺序；不做拖拽）。一键导出 PDF / Word（`.docx`，可在 Word 里继续改）。**描述字段支持轻量 Markdown**：`-` / `1.` 列表、`**加粗**`、`#` 标题；预览 / PDF / Word 共用 `core/services/markdown.ts`，PDF 导入 prompt 也要求 AI 用这套写法。**专业技能**：数据是 `{ items, description }`（旧数组读路径归一）；编辑区填技能名 + 熟练度，点「AI 生成描述」把清单改写成 3–5 条文字描述（也存 `description`，可手动改）；预览 / PDF / Word 有描述时用描述替换标签，无描述回退标签。
2. **AI 润色（区块级）+ 岗位版本** — 只润色三类卡片：个人摘要 / 每段工作经历 / 每个项目（`core/services/polish.ts::buildPolishTargets`），空的描述不进卡片（`/api/ai/polish/stream` 的 `section_key` 另有 `skills`，只供编辑区「专业技能 → AI 生成描述」用；`summary` 在编辑区也有「AI 生成摘要」按钮，空原文 + 简历上下文时允许生成）。服务端 `polish_section_stream` 按 `section_key` 套四套规则（读者 / 事实 / 好简历标准 / 输出）+ few-shot；**不新增原文没有的事实、技术、职责、数字**，缺失指标写 `[待补：具体指标]`；JD 只决定突出什么，不替用户加经历。**以好简历为目标**：与目标岗位相关的内容与关键词靠前、每条只讲一件事、动词强度不超过原文（参与不能写成主导）、原文关键事实（公司名/技术名/数字）不丢；个人摘要与专业技能描述会把简历里的经历 / 项目摘要（`buildResumeContext`）作为事实依据传入（`item_context`）；个人摘要按名片式收紧（3-4 行 / 总字数 ≤180 / 每行 ≤45 汉字、目标方向单独一行、`[待补]` 最多 1 个），技能描述按能力域分组、允许写技能通用能力或摘要里出现过的实际用法。结果左右对照（左原文灰底 / 右 AI 白底，浅绿标新措辞；`diffSegments` 为 token 级 LCS，不引依赖），支持应用 / 撤销 / 取消（AbortController）。岗位版本：基础简历复制出岗位版本（`parent_resume_id`，只允许一层），可关联一份 JD（`jd_analysis_id`）；润色时用 `format_jd_context` 拼 JD 语境；岗位推荐只读基础版本；删基础版本连带删岗位版本，删 JD 只断开关联。
3. **JD 分析** — 文本 / 图片 OCR / BOSS 扩展 / 链接抓取；AI 提取技术栈。技术栈多选 + 「导入选中」批量进技能库（按技能库实际列表判定已导入）；点技术名出由易到难的面试题（`/api/ai/skill-questions`，按 `required_level` 定难度上限，结果按技术+等级缓存）。**难度档**：easy = 入门基础（是什么 / 最基础用法，不考原理 / 源码 / 边界 / 性能），medium = 常用场景，hard = 原理与取舍；easy 允许概念题。**相似技术名**：导入前按 `findSimilarSkill`（忽略分隔符 / 大小写 / `js` 后缀，`node.js`≈`nodejs`）标「疑似重复」，批量前确认一次，只提示不合并。**五维解读**（`analysis_result.insights`）：业务 / 团队 / 职级 / 薪资 / 真实产出，每条先给判断再给 JD 依据，信息不足写「JD 未写明」。题目不再关联 JD。
4. **PDF 简历导入** — 上传 PDF，AI 解析为结构化 sections；旧格式自动迁移。
5. **技能库** — 技能 CRUD、分类筛选、自评熟练度、学习资源与面试题。**同名不允许重复**：`POST /api/skills` 按归一化名（去空白 + 忽略大小写）查重，命中 409（手建 / JD 导入 / 批量共用）；批量走 `POST /api/skills/bulk`（已有跳过）。**`proficiency` 可空，`NULL` = 用户没表态（UI 显示「未验证」），禁止用 0 或 50 冒充**；新建表单不预填、不落库，只有用户拖过滑块才算自评。**备注为新建必填**（出题时是该技能唯一语境）。
6. **知识图谱与评分** — 图谱是严格树（≤3 层 / 顶层 4–6 个，服务端发号 `1 / 1.2 / 1.2.3`），**生成一次、不提供重新生成**（A5：节点 id 是分数落点和笔记归属的锚）。学习计划把图谱切成单元（每单元带 `node_ids`，每个节点恰好覆盖一次），无图谱 409。**分数不落库**，`GET /graph` 时 `services/scoring.py` 现算；只有顶层主题有 score（`source` = feynman / quiz / mixed），第三层只有 `covered`。**两个口径分开数**：`mastered` = 费曼覆盖 **或** 自评「能讲清」；`tested`（费曼已验证）只认覆盖证据。**分数只认证据，自评不出分**。卡片 `graph_summary` 是覆盖率等数字的唯一来源，前端不另算。**知识图谱 UI 是「职树」左干右枝**：主干水位 = 已掌握比例；叶片四态（`leafStateOf`，客观证据优先）：`●` 费曼已验证 / `◎` 自评能讲清 / `◐` 听过 / `◌` 没接触；**点叶片直接切自评 0→1→2→0**（无独立自评弹窗）。有分的主题按 `tierOf` 五档着色（左竖条 + 分数徽标），配分数档图例；未测不上色。**不允许只靠颜色传达状态**。
7. **学习面板 / 笔记 / 问一问** — 单元面板页内打开（默认放大窗口，可点放大/还原，Esc 还原），支持讲解、资源、深入讲解、自加主题、笔记、问一问。问一问 / 聊天气泡的 markdown 渲染挂 `remark-cjk-friendly`（中文标点紧邻 `**加粗**` 才不失效）。**讲解档位**：三档 `了解 / 熟悉 / 精通` 来自简历/岗位要求的技能档位，标签不改；讲解端翻译成验收标准（知道即可 / 能上手用 / 能应对追问）。**深入讲解（含自加主题）默认比计划档位深一档**（了解→熟悉、熟悉→精通、精通封顶），单元概述不加深；`learner_background`（自评 + 计划里的现状理解）非空时注入生成端。**笔记按图谱节点 id 归属**：`skill_notes.unit_key` 存 `"4,5"` / `"2"`，老计划退回 `"step{n}"`；**前后端同一约定**（`core/models/skill.ts::unitKeyOf` 与后端 `unit_key`，改一边必须改另一边）。**问一问**（`POST /api/skills/:id/notes/chat`，SSE）：每单元一条对话，不读笔记、不要求先写笔记；语境 = 技能备注 + 这块图谱 + 这块已生成的 AI 讲解 + 这块深入讲解过的知识点（固定量每轮重拼，不随对话累积）；不判分、不落库。**只解答、不讨好**：不用「你说得对 / 很好的问题」；用户质疑时先核对语境与事实，再给准确结论（他错了给依据，他对了明确修正），不确定就说没写。打开抽屉不自动开场，给 3 个建议问题；点空白关闭；输入框 1–5 行自适应（Enter 发送 / Shift+Enter 换行，输入法选词不误发）。**自加主题**：不在图谱里的知识点，localStorage 按 用户+技能+单元 存，带「自加」标记、可删、每单元最多 10 个；走 `explain-topic` + `user_topic=true`，**不进图谱 / 不影响掌握分 / 不参与费曼诊断**；与图谱子点 / AI 关键词按归一化标题去重。**扩展内容**：工作台列出自加主题，点击打开对应单元、直接展示该主题讲解（有缓存读缓存，没缓存按 `user_topic` 生成），并自动滚到内容处。**学习面板悬浮图谱**：右下角「图谱」按钮打开全树抽屉，点叶片切自评，与工作台同一 store。**标注式提问便签**：划词「问一问」在右侧便签栏挂便签（锚定正文文字），点便签进入嵌套讲解页，可继续划词生成子便签；便签按 `unit_key` 整棵存服务端（`skill_annotations`，`GET|PUT /api/skills/:id/annotations`）。首次提问调 `POST /api/skills/:id/notes/topic` 生成 ≤12 字摘要主题（自由便签同样实时生成）；便签卡按正文 `mark[data-note-id]` 的视口位置纵向跟随滚动；卡片/竖条/链条节点/目录行右键可删除（级联子便签，确认后落盘）；**点嵌套讲解页标题可改主题**（Enter / 失焦保存，Esc 取消，落 `rename` → 整树 PUT）；从追溯链条点进便签页后点「← 返回」回到追溯链条。**收藏问一问**：便签可收藏（`Annotation.favorite`，随便签树存）；`GET /api/skills/favorites/annotations` 跨技能汇总本人收藏；侧栏「问一问收藏」`/favorites` 点开直达 `/skills/:id?unit=<step 或 unit_key>&note=<便签 id>`（深链可刷新，工作台自动打开单元面板 + 便签讲解页），返回回到该单元讲解；`?unit=` 同时接受 step 号与 unit_key。
8. **岗位推荐** — 代码编排 workflow（不是 agent）：简历画像 JSON（目标岗位 + 技能三源合并：技能块 / 项目技术栈 / 技能库；不看城市与过往职位）→ 单次 DeepSeek 联网搜索（多组查询词收 15–20 条）→ 输出解析（`_extract_json_array`：`None` = 失败 ≠ 合法 `[]`）→ 字段白名单 `_clean_job_item`（title/company 必填、url 须 http(s)，不合格跳过并打日志，不做内容过滤）→ 信封 `{status: ok|empty|error, message, jobs}`（HTTP 恒 200；error 只报错不丢缓存）。**渠道 / 地域 / 时效全靠 prompt 约束，没有代码闸门**：只找 BOSS直聘 / 猎聘 / 拉勾 / 智联 / 前程无忧 / 公司官网社招页；排除学校就业网、校招实习、内推、聚合搜索页、面经榜单；大厂不排除；30 天窗口只写进 prompt 与空结果文案。不做匹配打分（详情弹窗已有 AI 匹配分析）。`posted_at` 解析不了写 NULL，不猜。
9. **划词高亮笔记** — 技能库 AI 学习内容划词高亮 + 笔记，localStorage 持久化。
10. **面试题库（面试鸭真题）** — `/quiz` 只读浏览面试鸭公开题库（题库列表 / 题库题目 HTTP API，无需 MCP / 登录）。**答案形态**：不抓 / 不展示面试鸭节选与来源标签；`generate_answer_notes_batch` 每题输出 **350–600 字标准答案**（结论 → 原理/步骤 → 例子/场景 → 边界/误区）+ **3–5 条讲解要点** + `difficulty`；`answer_ai` 存 markdown，生成一次即缓存。页面按难度从易到难分组（入门 / 进阶 / 困难），默认遮答案，可收藏 / 标记已熟悉 / 只看已熟悉。**记忆卡**：答案和笔记默认遮住，先回忆再揭开；每题一条笔记，四档 Anki 自评（忘记 / 模糊 / 记得 / 简单）写回 `review_due / review_interval / review_ease / review_count`。**被动同步**：加技能时后台 `truth_sync.sync_skill_questions` 匹配技术题库、拉题、生成讲解入库，单技能上限 300 题；外部源为 GitHub 题库 README + 牛客公开搜索片段。**公司题库主动抓取**：`POST /truth/refresh`（当前技能库 ∩ 该公司题库），同一用户同时只跑一个。**不做页面即时加载**：AI 只在同步 / 抓取任务里跑，浏览页只读现成结果；任务记录 `ai_ms` / `ai_calls`。技术筛选与抓取技术都来自技能库技能名（`mianshiya.tech_keywords`：大小写不敏感、ASCII 按词边界、多词名拆词）。**跨题库同题按归一化题面去重**（忽略空白 / 标点 / 大小写，题源 id 不同也挡；被动同步与主动抓取共用 `services/question_dedupe.py`）；存量重复用 `scripts/dedupe_truth_questions.py` 合并（默认 dry-run，`--apply` 才删，保留有答案 / 笔记 / 复习记录的那条）。**技能侧出题保留**：`POST /api/questions/generate`、技能初测、答题场次、PDF 导出；`QuizList` / `/quiz/exam` 无入口。
11. **BOSS 直聘集成** — `frontend/boss-extension/` Chrome 扩展（manifest v3）采集职位页 → `POST /api/jd/from-boss`；另有 `GET /api/jd/by-url` + `/by-url/summary` 按链接抓取 JD。
12. **费曼学习房间（五维 rubric + 主题 × 覆盖率）** — 侧栏「费曼学习（内测）」。**一个单元一个房间**：新建选技能 + 学习单元，**房间名统一 `技能名·单元名`（后端强制；客户端传的自定义名不带技能前缀会被忽略）**；单元面板的费曼按钮按列表里的 `topic_ids` 找同单元房间，没有才创建，不会重复建。房间列表按进行中 / 已完成分组；**主题建好即固定**：进房不再选主题，标题旁只展示该主题的第三层子点状态（已覆盖 / 提及未讲清 / 未涉及，不可点选；旧的多主题房间按第一个主题固定）。**房间内嵌问一问**：复用该单元的问一问会话（同一 `chatStore` / 本地存储），进出房间对话保留。房间页旁注式：讲解是正文，房间回应挂在每轮下方（蓝线 + spark），右栏放手动问题 + **问题队列**；**每轮必须选一个第二层主题讲解**（`node_id` 必填，取房间固定的主题）；主题选择器在标题旁，点开才展开。首次进房有 `feynman-room` 导览。**问题队列**：诊断器每轮产出的候选追问全部写进 `feynman_questions`（同题面去重、open 上限 60），右侧下方可「忽略（直接从队列删除）/ 已解决 / 重开」；房间不再追着问——**每轮最多 1 个问题、不追加辅助问题**；用户说「这个问题先忽略 / 先跳过」时接受，不换措辞重问。**开场**：建好后 `POST /topics/:id/opening`（SSE `seed` → `delta` → `done`）先代拟一句「初学者记忆模糊」的第一人称讲述（`action="opening_hint"`，role=user，准确度约 0.3–0.6，只给框架 + 关键名词），房间再只肯定框架、鼓励顺着继续（`action="opening"`；不提问、不追问细节、不纠正、不补知识）；两条消息只生成一次，失败静默。**seed 不参与评分 / 五维证据 / 报告**，只是帮用户启动。**五维**：准确性 / 无术语简化 / 因果结构 / 边界与反例 / 迁移举例，四档 **0 / 0.3 / 0.6 / 0.9**（诊断调用 `max_tokens 8192`；4096 偶发只剩思考、正文为空）；**每维必须附用户本轮原话证据**（`_grounded` 校验，摘不出就丢这一维），单轮最多更新 3 维。**每轮流程**：诊断 → 代码选动作（准确性 ≤0.3 → 事实核验 ×2；术语 / 无术语简化 ≤0.3 → 术语解压一次，术语队列 FIFO 最多 5 个；否则苏格拉底追问：跌破稳定值的维度优先 → 最低维 → 没测过的维度 → 五维齐后换未覆盖子点）→ 流式回复 → 证据落 `feynman_rubric_evidence` → 覆盖子点累计。**稳定值棘轮**：升级立即生效、降级挂起一次（确认用保级回答那次的档位），某轮没更新不算断。**只有第二层主题出分**：`score = max(0, round((准确性档位分 − min(10, 其余四维扣分和)) × max(覆盖率, 0.75)))`；子点专属的 <0.6 只影响覆盖 / 黄框，不进主题稳定值；**五维都有稳定值才出分**；覆盖三态（未涉及 / 提及 / 覆盖），「覆盖」= 本轮准确性 ≥0.6 + 至少一句解释性内容。**问题跟踪**：主题级准确性 ≤0.6 时，卡点内容 = **主题摘要**（诊断器给的 8–16 字名词短语，如「xlsx 与 HTML 标签结构的区别」；退回 `missing` / `judge_reason`，不抄用户原话；没有摘要不建项），首次低分只触发保级提问、仍低才自动记项，回到 0.9 自动解决；子点错误不建项。卡点「去学」带 `room` 参数，工作台未掌握点卡片有「返回房间」入口。SSE 首帧 `diagnosis` → `reflection`（一句具体表扬 + 一句复述，失败为空）→ `response` 流 → `done`。房间聊天状态按房间 id 隔离。记忆只存五维证据 + 会话，不做跨房间画像。
13. **评审管线** — 只服务出题：`generate_skill_questions` 生成后经单个评审 agent（讲师 + 学习者双视角一次调用）评审，只有 `severity=critical` 才反馈增量注入重新生成（棘轮回滚，上下文不丢），minor / suggestion 只记录；无 key / 解析失败放行。**讲解**走「生成 → 评审兼编辑」（编辑直接输出修订全文，不回生成器），修订目标固定五条（补注解 / 流畅度 / 结构 / 篇幅 ≤1.2 倍 / 掌握程度适配），禁止新增事实；输出不以 `##` 开头就回退原稿。**开关 `_ENABLE_EXPLAIN_EDITOR` 当前为 False**（只出生成稿，代码保留）。**学习计划不走评审**，硬约束由 `_validate_plan_coverage` 代码闸门判定。
14. **AI 审计 + 防提示词注入** — 单点包装 `client.chat.completions.create`（`_get_client` 内 `_patch_audit`，幂等，覆盖全部调用点含 feynman）：每次调用一行 JSON 落 `backend/logs/ai_audit.log`（RotatingFileHandler 5MB×3，字段 feature/status/injection/token/耗时/**完整 messages（提示词）/tools（工具定义）/tool_calls（模型实际发起的工具调用）**/生成全文；messages 与 tool_calls 落盘前脱敏；流式 usage 取最后 chunk，取不到按 4 字符/token 估算）。**所有 AI 调用路径都要打点**：OpenAI SDK 走 `_patch_audit` 单点；岗位推荐的 httpx 搜索路径单独带 messages/tools 打点。**落盘前脱敏**（email / 手机 / 身份证 / `sk-` key / Bearer / `api_key=`；`chars` 按原文长度）；人名等自由文本不做正则猜测。安全两层：L1 防注入声明 + user 内容 `<user_input>` 定界；L2 注入正则（忽略指令 / system prompt / 角色扮演 / DAN）命中标 `injection=1`。审计失败只吞不影响主流程。**`duration_ms` 单位就是毫秒**（调用方传 `(monotonic()-start)*1000`，别再乘 1000；TC-AUDIT 有单位断言）。Agent 调用用 ContextVar 记 agent 名。
15. **AI 配置** — key 走 `.env`（用户自填 key 的设置页已下掉，不要恢复）。**模型名唯一来源 `settings.deepseek_model`**。岗位推荐 / 资源联网搜索走 DeepSeek 专属 `/anthropic` + `web_search`，**key / 端点 / 模型单独拆开**（`DEEPSEEK_SEARCH_API_KEY` / `_BASE_URL` / `_MODEL`），主 AI 端点可换不支持搜索的服务；没配搜索 key 时岗位推荐走 error 信封、资源搜索跳过。
16. **首访导览** — driver.js，`core/services/onboarding.ts` 的 `TOURS` 注册表一份导览一个 id；「看过」标记按 id + 用户隔离（`onboarding__tour__{id}__u{userId}`，旧单键只读并迁移）。welcome：`/resumes` 一次 5 步（欢迎 → JD → 技能库 → 题库 → 新建简历）；jd-result：真正分析成功且非降级壳后一次 3 步。走完 / 跳过 / Esc / 切页都算看过，**没有问号重开入口**。锚点走 `data-tour` 属性（认锚点不认文案）；锚点没渲染就跳过该步。
17. **账号与隔离** — 邮箱 + 密码 + 邀请码注册（`INVITE_CODES` 逗号分隔，空 = 关闭）。会话走 HttpOnly Cookie（`rp_session`，SameSite=Lax，30 天；库里只存 sha256）；密码 stdlib scrypt（未知邮箱也跑 dummy hash）。**按 id 取改删统一 `owned_or_404`（404 不泄露存在性）**，列表 / 刷新显式按 user 过滤，岗位刷新只删本人缓存，技能同名查重按用户。**首个注册用户接管全部存量行**（`WHERE user_id IS NULL`）。CSRF：SameSite=Lax + 写请求 Origin/Host 校验。限流：登录 10 次/分、注册 5 次/分（单进程内存）。BOSS 扩展：`EXTENSION_TOKEN` 只对 `/api/jd/from-boss`、`/by-url/summary` 生效，落首个用户。`/login` 在 Layout 外，其余路由进 `ProtectedLayout`；业务 401 → `auth:unauthorized` → 清 store + 回登录。SMTP：stdlib smtplib + `asyncio.to_thread`，`SMTP_HOST` 空 = 关闭；开发可开 `MAIL_DEV_LOG=true` 把链接打到后端日志（生产必须关并配 SMTP）；**邮箱验证不挡登录**，未验证只在顶部横幅提示；token 一次性（验证 24h / 重置 1h）；重置密码踢掉全部会话并标记邮箱已验证；忘记密码对未知邮箱回同一句。
18. **自评 / 初测口径** — 自评存 `skills.self_assessment`（`{node_id: 0|1|2}`），费曼讲到子点服务端覆盖写入（覆盖=2、只提及=1、没讲到不动）。原一键摸底（`POST /api/quiz/assessment`，12 题 = 8 单选 + 4 多选，单元 = 顶层节点）后端与结果页保留、**没有任何入口**；无图谱 409；全部单元 0 题 503 不落库。不加表不加列：技能归属从题目 `skill_ids[0]` 反推，单元分在 `GET /sessions/:id` 现算。结果页只看本场，工作台 / 技能卡累计全部历史证据。
19. **游客示例模式** — `/`、`/resumes`、`/jd`、`/skills` 对游客开放（复用真实页面 + `core/demo/demoContent.ts`，**id 全为负**，登录后按 `id < 0` 清示例再拉真实数据）；`/quiz`、`/feynman`、`/feynman/:id` 也在白名单（前缀）。功能入口统一弹「登录后使用」ConfirmDialog，其余路由由 `ProtectedLayout` 挡回 `/login`。**游客页面不发任何 API**（401 会被全局踢出）；岗位推荐 `{user && …}`，导览无 user 不弹。收藏 / 笔记 / 自评等写操作弹登录。
20. **体验版额度 + CDK** — `users.plan`（trial / vip），站主（`OWNER_USER_ID`）与兑换码用户不限。额度集中在 `services/quota.py::TRIAL_LIMITS`：简历 2 / 岗位版本 2 / 润色 3 / JD 5 / 技能 2 / 费曼房间 1 / 深入知识点 5 / 面试题 AI 50；能从业务表数的就从业务表数（润色与深入知识点记 `usage_events`）。`POST /api/auth/redeem` 兑换 → `vip`；`GET /api/auth/quota` 查额度；`scripts/create_cdk.py` 发码；`scripts/check_env.py` 上线前查 `.env`（不打印密钥）。**面试题同步**：批量加技能一次最多为 5 个新技能拉题（`BULK_SYNC_LIMIT`），其余在题库分类显示「未加载」点击补题（202 后台任务）；并发 `TRUTH_SYNC_CONCURRENCY`（默认 3）；体验版单技能 10 题、总 50，额度用完不建空题。
21. **AI 评测** — `backend/scripts/run_eval.py`：`feynman`（30 case / 36 turn，规则判档位/动作/覆盖/状态，`--judge` 按 C1–C5 判回复，`--repeat` 出 pass@1/pass^k）、`polish`（8 例，纯规则查新增数字 / 丢要点 / 篇幅）、`truth`（15 题 golden set）、`safety`（注入必中 / 正常不误杀 / PII 掩码）、`degraded`（无 AI 兜底 + 脏输出清洗）。`--dry-run` 只校验结构；`--min metric=value` 设门禁（低于退出码 1）；报告写 `backend/tests/evals/reports/`。CI：`tests.yml` 常跑结构 + 安全/降级；`eval.yml` 手动/每周跑真实模型，无 key 自动跳过。
22. **AI 调用治理** — `services/ai_gate.py` 在 `_patch_audit` 单点拦：全局并发（`AI_MAX_CONCURRENCY`=8）+ 单用户并发（`AI_USER_MAX_CONCURRENCY`=2）、429/超时/连接错误指数退避（`AI_MAX_RETRIES`）、连续失败熔断（`AI_CIRCUIT_FAILURES` / `AI_CIRCUIT_SECONDS`）。用户 id 由 `get_current_user` 写 ContextVar，后台 `create_task` 继承。补题排队上限 `TRUTH_TASK_MAX_PENDING`=20。流式在消费阶段占额度。**多实例部署时把这一层换成 Redis**。
23. **站主管理后台** — `/admin` + `GET /api/admin/overview`（今日/本周调用与 token、错误率、p95、按功能消耗、闸门、补题排队、用户/额度、CDK、题库）、`GET /api/admin/audit`（response 截断 200 字）、`GET|POST /api/admin/cdk`、`GET /api/admin/users`。非站主 403（`users.id == OWNER_USER_ID`）；`UserOut.is_owner` 驱动入口。数据来自审计日志与业务表，不新增埋点表。
24. **学习记录** — `/study`：GitHub 式日历 + 当天板块时长。一张 `study_bucket` 表，按 `(user, day, bucket_key) → seconds` 累加，bucket 是客户端生成的稳定键（`unit:<skillId>:<unitKey>` / `skill:<id>` / `skills` / `feynman:<roomId>` / `feynman` / `quiz` / `resume:<id>` / `resume` / `jd`）；label 由客户端写，服务端只 upsert，**不 join、不解析**。**会话式计时**：进入板块开始，每 30 秒落一次盘，离开 / 切后台 / 关页前补报；页面可见且 5 分钟内有交互才算；路由归 `scopeForRoute`，单元面板打开时用 `studyFocus` 覆盖到单元；游客不计。多标签页仍会重复计时。`/study` 每 30 秒拉数据，数据没变不 setState。**不做动作流水**（没有「打开单元」事件）。**第一期剩余未做**：单元全部子点有标记 → 面试题 `?tech=` 提示、费曼未测单元高亮。

## 跨模块硬约束

- **创建 / AI 动作一律走 `singleFlight`**（JD 分析、出题、建场次、交卷、开房间…），按「动作 + 载荷」单飞，成功失败都释放；只置灰按钮不够（重试入口也得能真的再发）。
- **AI 失败一律降级不阻断**：无 key / 网络 / 解析失败返回兜底内容或信封，不抛到页面上；前端用 `AIErrorBox` 提供重试。
- **前后端共用的约定只能有一份**：`unit_key`、分数档阈值（`tierOf`）、配色（`tierStyles.ts`）、模型名（`settings.deepseek_model`）、端口。改一边必须同步另一边。
- **自评 / 未测 / 失败要分开表达**：`NULL` 不等于 0；「未测」不显示 0；失败不落库、不冒充空结果。
- **数据隔离**：新根表带 `user_id`，列表显式过滤，按 id 取改删走 `owned_or_404`。
- **AI 生成不得新增事实**：润色 / 讲解 / 费曼只允许在原文范围内改写或提问；缺失数字写占位符。
- **审计与注入防护是单点包装**，新 AI 调用点不要再各自写一遍日志 / 限流 / 脱敏。
- **数据库方言分叉只允许两处**：`connection.init_db` 的 SQLite 补列 / PRAGMA（PG 由 `create_all` 建全）与 `ai.py` 的 `ai_cache` upsert（按 `db.bind.dialect.name` 选 `pg_insert` / `sqlite_insert`）。其余查询必须跨库通用。
- **分数措辞跟来源走**：只有费曼五维齐叫「掌握度」，quiz 叫「正确率」，混合叫「参考分」。
- **页面高度别硬编码 100vh**：Layout 右侧是 flex 列 + `main` 自适应滚动（顶部横幅会占高），页面用 `h-full`，别自己算 `100vh-xxx`（费曼页踩过：邮箱横幅 43px 没算进去，整页多出一段空白滚动）。

## 端口与运行

| 服务 | 端口 | 命令 |
|---|---|---|
| 后端 FastAPI | **8001** | 在 `backend/` 下 `uvicorn app.main:app --port 8001 --reload`（`from app.config import`，必须以 backend/ 为根） |
| 前端 Vite proxy | → `:8001` | `frontend/vite.config.ts` proxy target |
| 前端 Vite dev | **5173** | `npx vite --port 5173` |

改后端端口须同步 `frontend/vite.config.ts` 的 proxy target 和 `backend/app/main.py` 的 CORS allow_origins。

**坑：Windows 下 uvicorn `--reload` 会静默失效**（reload 过一次后不再响应改动，进程继续供旧代码）。改完后端代码后用 `curl :8001/openapi.json` 核对路由，对不上就重启，别信 reload。前端 5173 可能被孤儿 vite 占用 —— 新实例落到 5174，proxy 不受影响。

**坑：Windows 上 `localhost` 一律别写进服务间连接**：解析先到 `::1`，但 uvicorn / Docker 只监听 IPv4。本地 `DATABASE_URL` 写 `localhost` 时 asyncpg 首连要卡约 21 秒才回退；`frontend/vite.config.ts` 的 proxy target 也必须写 `http://127.0.0.1:8001`（写 `localhost` 待机唤醒后会出现 `ERR_ADDRESS_IN_USE` / `ERR_NO_BUFFER_SPACE`）。`connection.py` 已把 PG 的 loopback 主机名规范成 `127.0.0.1`，且开启 `pool_pre_ping=True`（待机后连接池里的死连接自动重连）。浏览器访问前端 `http://localhost:5173` 或 `http://127.0.0.1:5173` 均可（Vite `host: "::"` 双栈监听；`CORS_ORIGINS` / CSRF 白名单同时含两种 origin）；**不要强制重定向 localhost → 127.0.0.1** —— localStorage 按 origin 隔离，换 origin 会让划词高亮笔记等本地数据看起来「消失」。`server.watch` 已忽略 `tests/` / `tsconfig.tsbuildinfo` / 构建产物，跑测试不再触发整页刷新。

日常本地启动可直接双击根目录 `start.bat`（自动拉起 Docker Desktop / Postgres + 后端 + 前端的独立窗口，不依赖 Claude Code 会话，待机或关掉会话后台服务仍在；停止用 `stop.bat`）。

## 技术栈

| 层 | 技术 | 约束 |
|---|---|---|
| 前端 | React 19 + Vite 6 + Tailwind v4 | SPA，react-router-dom v7；**必须路由级 `lazy` + Suspense**，PDF / docx 等重依赖随页面按需拉，不进主 bundle |
| 后端 | Python 3.11 + FastAPI 0.115 + SQLAlchemy 2.0 | REST，异步引擎 |
| AI | DeepSeek API（OpenAI SDK） | 流式 SSE；推理模型 `max_tokens ≥ 8192`、长任务 `timeout 120` |
| PDF | @react-pdf/renderer v4 | **必须用 `NotoSansSC` 字体**；渲染在 `pdf.worker.ts`（字体解析 + 子集化 4–8 秒，放主线程会冻页面） |
| Word | docx v9 | 动态 import 独立 chunk，只在导出时拉 |
| 状态管理 | Zustand v5 | 零 DOM 依赖，store 只暴露 async action |
| 数据库 | PostgreSQL 16 + asyncpg | 生产与本地开发都走 PG（`docker compose up -d postgres`）；**pytest 例外**：conftest 用内存 SQLite。从 SQLite 迁移用 `scripts/migrate_sqlite_to_pg.py` |
| 测试 | pytest + httpx + vitest + Playwright | 后端 397 / 前端 234 / E2E 16 |
| 数据源 | 面试鸭公开 API（httpx） | 无需 MCP / 登录 |

## 架构

### 模块关系

```
React SPA (Vite)
  ├─ core/   纯逻辑：api(HttpClient + singleFlight) / models / stores(Zustand) / services(排序、润色、PDF、docx、markdown、缓存、学习记录…)
  └─ web/    UI：components / pages / hooks
        │ REST /api（proxy）
        ▼
FastAPI（12 个 router，约 76 条路径 / 100 个 endpoint）
  ├─ api/       auth resumes templates jd_analysis skills ai jobs quiz truth feynman study admin
  ├─ models/    23 张表
  ├─ schemas/   7 个模块
  ├─ services/  ai_service / job_service / feynman / rubric / scoring / mianshiya / truth_sync / audit / ai_gate / quota
  └─ database/  engine / session / init_db
        ▼
PostgreSQL 16（生产 / 本地）；pytest 用内存 SQLite
```

### 前端目录（core/ui 分层）

```
frontend/
├── core/                       ← 纯逻辑层，零 DOM 依赖
│   ├── api/                    types.ts(接口) / client.ts(fetch) / singleFlight.ts
│   ├── models/                 resume section template skill jd job feynman quiz truth
│   ├── demo/                   demoContent.ts（游客示例，id 全负）
│   ├── stores/                 8 个：auth resume skill job feynman quiz truth chat
│   └── services/
│       ├── resumeService.ts    区块排序 / 完成度 / gap / 旧格式迁移；`sections.__order`
│       ├── polish.ts           润色目标 / 套用 / 清洗 / diffSegments
│       ├── markdown.ts         描述字段的轻量 Markdown → 块 + 行内加粗
│       ├── pdfService.ts       PDF 导出入口（发 worker / 收 Blob）
│       ├── pdf.worker.ts       @react-pdf 渲染 + CJK 字体注册（vite react() 排除它和两个 PDF 组件）
│       ├── docxService.ts      简历导出 Word（resumeToDocBlocks 可单测）
│       ├── studyLog.ts         学习时长上报 / 日历 / 当日接口
│       ├── studySession.ts     路由 → 板块 bucket + 会话时长判定（纯函数）
│       ├── studyFocus.ts       页面级板块覆盖（技能名 / 单元标题 / 房间名 / 简历名）
│       ├── localCache.ts       AI 结果缓存（服务端 `ai_cache` 的异步封装）
│       ├── onboarding.ts       导览注册表（data-tour 锚点）
│       ├── highlights.ts       划词高亮 + localStorage
│       ├── scoring.ts          笔记 / 康奈尔本地工具
│       ├── lastUnit.ts         最后打开的单元（继续学习）
│       └── userTopics.ts       自加主题（localStorage；与后端无关）
├── web/
│   ├── components/             Layout / ProtectedLayout / SectionForm / ResumePDF / QuizPDF / PolishSectionCard /
│   │                           ResumeVariantBar / KnowledgeGraph(+tierStyles) / LearningPanel / WorkbenchLearningPath /
│   │                           MarkdownContent / HighlightableMarkdown / AIErrorBox / ConfirmDialog / LoadingDots /
│   │                           EmptyIcons / ElapsedTime / AppTour / RedeemDialog / JobRecommend / JobDetailModal /
│   │                           TruthTag / SproutMark / AnimatedNumber / AssessmentUnits / FloatingNote / QuestionCard / SkillLens
│   ├── pages/                  Login / ResumeList / ResumeEditor / JDAnalysis / SkillLibrary / SkillWorkbench /
│   │                           TruthLibrary / TruthQuestion / TruthRefresh / QuizSession / QuizRecords /
│   │                           QuizRecordDetail / FeynmanRoomList / FeynmanRoom / StudyLog / Admin
│   └── hooks/                  useEntrance / useHighlights / useLoginPrompt / useStudySession
├── boss-extension/             BOSS 直聘 Chrome 扩展（manifest v3）
├── src/                        App.tsx（路由）/ main.tsx（监听 auth:unauthorized）/ index.css
├── tests/                      vitest 单元
└── e2e/                        Playwright（workers=1，独立 e2e.db）
```

### API 路由总览

**76 条路径 / 100 个 endpoint**（以实跑 `/openapi.json` 为准）。除 `/health` 与 `/api/auth/*` 外全部要求登录（`rp_session` Cookie；`/api/jd/from-boss`、`/api/jd/by-url/summary` 额外接受 `X-Extension-Token`）。

```
GET    /health                          → 健康检查（公开）

# 账号（公开）
POST   /api/auth/register               → 邀请码注册（201 + Cookie；首个用户接管存量）
POST   /api/auth/login                  → 登录（200 + Cookie；错邮箱/错密码同文案 401）
POST   /api/auth/logout                 → 登出（204）
GET    /api/auth/me                     → 当前用户（含 email_verified / plan）
GET    /api/auth/quota                  → 额度摘要 {plan, unlimited, limits, used}
POST   /api/auth/redeem                 → CDK 兑换（已 VIP / 无效 / 用完 400）
POST   /api/auth/verify-email           → 一次性验证（204）
POST   /api/auth/resend-verification    → 重发（3 次/10 分钟；无 SMTP 503）
POST   /api/auth/forgot-password        → 未知邮箱也回同一句（200）
POST   /api/auth/reset-password         → 重置并踢掉全部会话（204）

# 简历
POST   /api/resumes                     → 创建
POST   /api/resumes/import-pdf          → PDF 导入 + AI 解析（⚠️ 硬编码 template_id=1）
POST   /api/resumes/:id/variants        → 创建岗位版本（无岗位 422；从岗位版本再建 400）
GET    /api/resumes                     → 列表（默认只基础版本；?parent_id= 列岗位版本）
GET|PUT|DELETE /api/resumes/:id         → 详情 / 更新 / 删除（基础版本连带删岗位版本）

# 模板
GET    /api/templates  · GET /api/templates/:id

# JD 分析
POST   /api/jd/analyze                  → AI 分析 + 自动导入技能
POST   /api/jd/analyze-image            → 图片 OCR → analyze_jd（10MB 上限）
GET    /api/jd/analyses (?resume_id=) · GET|PUT|DELETE /api/jd/analyses/:id
                                          （PUT 的 title 无对应列，静默失效）
POST   /api/jd/from-boss                → BOSS 扩展采集
GET    /api/jd/by-url · /by-url/summary → 按链接抓取

# 技能库
POST   /api/skills                      → 创建（归一化名查重，同名 409）
POST   /api/skills/bulk                 → 批量导入（已有跳过，回 {created, skipped}）
GET    /api/skills (?category=)         → 列表，每条带 graph_summary
PUT|DELETE /api/skills/:id
GET    /api/skills/:id/graph            → 图谱 + scores（现算）+ self_assessment
PUT    /api/skills/:id/self-assessment  → {ratings: {node_id: 0|1|2}}（只合并不覆盖；费曼覆盖写入）
POST   /api/skills/:id/sync-questions   → 手动补题（202 后台）
POST   /api/skills/:id/graph            → 生成图谱（一次）
GET|POST /api/skills/:id/learning-plan  → 读取 / 由图谱切分（无图谱 409）
GET|POST /api/skills/:id/resources · PUT|DELETE /resources/:rid
GET|PUT  /api/skills/:id/notes          → Cornell 原文（unit_key 归属，PUT 覆盖）
GET    /api/skills/favorites/annotations → 跨技能汇总本人收藏的便签（favorite=1）
GET|PUT  /api/skills/:id/annotations    → 一个单元整棵便签树（含 favorite / title / messages）
POST   /api/skills/:id/notes/chat       → 问一问（SSE；不要求先写笔记、不判分、不落库）
GET|PUT /api/skills/:id/progress        → 学习单元勾选 {unit_key, completed}
GET|POST /api/skills/:id/questions · PUT|DELETE /questions/:qid

# AI
POST   /api/ai/polish/stream            → 区块级润色 SSE（content 空 422，JD 不属于本人 404）
POST   /api/ai/explain-topic            → 讲解（node_ids 为内容边界；资源走独立端点；
                                            评审兼编辑开关默认关，不合格回退原稿）
POST   /api/ai/recommend-resources      → 资源推荐（返回可直接拼接的 markdown 块，失败空串）
POST   /api/ai/cornell-prompts          → 康奈尔线索（固定五维）
POST   /api/ai/skill-questions          → 面试题（按 required_level 定难度上限，评审管线）
GET|PUT|DELETE /api/ai/cache            → AI 结果缓存（>200KB 413）

# 岗位推荐
GET    /api/jobs                        → 缓存列表（含 posted_at）
POST   /api/jobs/refresh                → 画像 → 单次联网搜索 → 信封 {status, message, jobs}（HTTP 200）

# 真题库
POST   /api/truth/refresh               → 公司题库主动抓取（单飞；202）
GET    /api/truth/refresh/:id · DELETE  → 任务状态 / 取消（已入库保留）
GET    /api/truth/questions (?q= &difficulty= &favorite= &familiar= &limit= &offset=)
GET    /api/truth/questions/:id
PUT    /api/truth/questions/:id/state   → favorite / familiar / note / review_rating(again|hard|good|easy)
GET    /api/truth/posts · GET /api/truth/posts/:id

# 学习记录
POST   /api/study/time                  → 累计学习时长 {day, bucket_key, label, seconds}（204；
                                           唯一键 (user, day, bucket_key)，单次截 120 秒）
GET    /api/study/calendar?days=365     → 每天 {day, seconds}
GET    /api/study/day?date=YYYY-MM-DD   → {day, seconds, buckets:[{key,label,seconds}]}

# 管理后台（仅站主）
GET    /api/admin/overview · /audit · /users · /cdk ; POST /api/admin/cdk

# 技能出题与答题场次（quiz.py，挂 /api 根）
POST   /api/questions/generate          → AI 出题（practice 自定义 / exam 固定 10+5+3）
GET    /api/questions (?skill_id= &type=) · GET|DELETE /api/questions/:id
POST   /api/quiz/assessment             → 初测建场（无图谱 409，全降级 503 不落库）
POST   /api/quiz/sessions · GET /api/quiz/sessions (?mode= &status=)
GET|DELETE /api/quiz/sessions/:id       → 详情（assessment 带 unit_scores）/ 删除
POST   /api/quiz/sessions/:id/submit    → 交卷（选择直接比对，问答 AI 评分）

# 费曼学习房间
GET    /api/feynman/rubric              → 五维定义
POST   /api/feynman/topics              → 建房（一个单元一个房间：传该单元 node_ids 与 name，
                                            默认名 `技能名·主题名`）
GET    /api/feynman/topics              → 房间列表（带 `topic_ids`，前端判断该单元是否已有房间）
GET    /api/feynman/topics/:id
POST   /api/feynman/topics/:id/opening  → 开场：AI 代拟一句初学者水平讲述（seed, `opening_hint`）+
                                            房间鼓励（`opening`）。SSE `seed` → `delta` → `done`；
                                            已生成回放；seed 不参与评分/报告
POST   /api/feynman/topics/:id/message  → 讲解（SSE diagnosis → reflection → response → done）
POST   /api/feynman/topics/:id/report   → PPT 报告
DELETE /api/feynman/topics/:id
POST   /api/feynman/topics/:id/problems · PUT .../problems/:pid
PUT    /api/feynman/topics/:id/questions/:qid → 问题队列状态 {status: open|resolved}
DELETE /api/feynman/topics/:id/questions/:qid → 忽略并删除该问题（204）
```

### 数据流

```
PDF 上传 → AI 解析 → sections；JD → AI 分析 → tech_stack + 自动导入技能
编辑区块 → SectionForm → Store → API → PostgreSQL
岗位版本 → POST /variants（内容快照 + JD 关联）
润色 → POST /api/ai/polish/stream → SSE → diff → 应用/撤销
岗位推荐 → 画像 JSON → 单次联网搜索 → 字段白名单 → 信封 → 缓存 → 卡片/详情
JD 图片 → OCR → analyze_jd；BOSS 扩展 → from-boss
出题/初测 → 作答 → 交卷判分 → 记录页；技能初测按顶层单元出场次单元分
学习 → 会话计时（进入板块 / 每 30 秒 / 离开补报）→ study_bucket 按 (day, bucket) upsert → /study 日历 + 板块时长
```

## 数据库表结构

> **9 张根表带 `user_id`**：`resumes` / `jd_analyses` / `skills` / `jobs` / `questions` / `quiz_sessions` / `feynman_topics` / `interview_posts`（这 8 张 nullable，历史原因）+ `study_bucket`（非空）。子表通过父记录继承归属；`templates` 全局共享。按 id 取改删一律 `owned_or_404`，列表显式按 user 过滤。

| 表 | 字段 | 约束与说明 |
|---|---|---|
| **users** | id, email(unique, index), password_hash, plan(trial/vip), email_verified_at, created_at | scrypt 密码；`plan=trial` 走额度，`vip` 与 `OWNER_USER_ID` 不限。首个注册用户接管 `user_id IS NULL` 的存量行。`email_verified` 是 property，不落库 |
| **cdk_codes / cdk_redemptions** | code(unique)、max_uses、used_count、expires_at；兑换记录 (code_id, user_id) 唯一 | `create_cdk.py` 发码，兑换事务里 `used_count += 1` |
| **usage_events** | id, user_id, kind, created_at | 按次额度（polish / explain_topic）；能从业务表数的额度不写这张表 |
| **auth_sessions / auth_tokens** | token_hash(unique, index)、expires_at；tokens 另有 kind(verify/reset)、used_at | 只存 sha256；Cookie `rp_session`（HttpOnly / Lax / 30 天）。token 一次性（验证 24h / 重置 1h）。不建外键 |
| **resumes** | id, title, template_id, sections(JSON), target_company, target_position, parent_resume_id(nullable, index), jd_analysis_id(nullable, index), created_at, updated_at, user_id | `parent_resume_id` NULL = 基础，有值 = 岗位版本（一层；应用层级联删除）。删 JD 置空版本关联。**`__order` 是保留键**（自定义区块顺序），后端不透明存取 |
| **templates** | id, name, description, structure(JSON), is_default | 3 套种子模板（启动幂等补齐） |
| **jd_analyses** | id, company, position, jd_text, tech_stack(JSON), analysis_result(JSON), resume_id(FK), created_at | 五维解读在 `analysis_result.insights` |
| **skills** | id, name, category, proficiency(**nullable; NULL=未验证**), source, notes, learned_at, created_at, updated_at, learning_plan, knowledge_graph(JSON, **nullable; NULL=未生成**), completed_units(JSON 文本), self_assessment(JSON, nullable) | `has_graph` 是 property。`learning_plan` 由图谱切分（steps 带 `node_ids`，每节点恰好一次）。**分数不落库**，`GET /graph` 时 `scoring.py` 现算（`scores: {id: {score, source, source_count, answered, own, coverage, covered}}`；只有顶层有 score，未测 null；`answered`/`own` 只数直接证据）。`self_assessment` = `{子点 id: 0|1|2}`。列表再聚合 `graph_summary`（覆盖率 / 知识点数 / 层数 / 单元数 / mastered / done_units / next_unit） |
| **learning_resources / interview_questions** | skill_id(FK), … | 资源 / 技能题 |
| **skill_notes** | skill_id(FK, CASCADE), unit_key, cornell(JSON 文本), sticky(文本), updated_at | **`unit_key` = 图谱节点 id 逗号连接**（`"4,5"`），老计划 `"step{n}"` —— 不用步骤号，重新切分会让旧笔记静默错位。同 (skill_id, unit_key) 唯一，PUT 覆盖；只传一个字段时保留另一个 |
| **ai_cache** | user_id(index), cache_key, value, updated_at；(user_id, cache_key) 唯一 | 讲解 / 线索 / 关键词 / JD 面试题。前端 `localCache.ts` 异步读它 |
| **jobs** | … posted_at(String(10), **nullable; NULL=日期未知**) … | `posted_at` 只在能解析成 YYYY-MM-DD 时写；30 天窗口由 prompt 约束；刷新整批替换 |
| **questions** | type, question_text, options(JSON), correct_answer, skill_ids(JSON), node_id, jd_analysis_id(FK, **遗留列**), created_at | **`skill_ids` 是数字 JSON 数组（`[1, 2]`）**；按技能筛题必须用 `Question.skill_id_list`（Python 过滤），SQL `LIKE '%"1"%'` 匹配不到。`jd_analysis_id` 不再读写，只为兼容老库 |
| **quiz_sessions / quiz_answers** | … | 场次 / 逐题作答与判分（问答题 `is_correct` 为 null） |
| **interview_posts** | user_id, company, source, title, url, author, posted_at, content；(user_id, url) 唯一 | title = 题库名，url = 题库链接，content = 说明 / 原文 |
| **truth_questions** | post_id(FK, CASCADE), question, source_question_id(**String(128)**), answer_original(旧), answer_ai, tech_tags(JSON 文本), difficulty, note, review_*(due/interval/ease/count/last_reviewed_at), round, sort_order, favorite, familiar, created_at | `source_question_id` 用于跨题库去重，**长度 128**（牛客复合 id 会超 40，PG 会拒绝超长值）。`answer_ai` = 350–600 字标准答案 + 要点；`review_*` 由四档自评写回 |
| **feynman_topics** | skill_id(FK), name, status, weak_points(JSON), knowledge_points(JSON), covered_points(JSON), mentioned_points, pending_terms, level/breadth_left/depth_left/learning_summary(**旧列，不再更新**), user_id | `knowledge_points` = 所选第二层主题 + 直接子点（建时冻结）；`covered_points` 只增；`mentioned_points` = 只提及；`pending_terms` = 术语队列 |
| **feynman_messages** | topic_id(FK), role, content, level(旧), action(fact_check/term_decompress/socratic/opening/opening_hint/…) | `action` 记该轮房间动作；开场 = `opening_hint`（AI 代拟的用户侧示例）+ `opening`（房间鼓励），各一条。`opening_hint` 不计分、不进报告 |
| **feynman_problems** | topic_id(FK, CASCADE), content, source(manual/rubric), node_id, dimension, status, resolved_at | rubric = 主题准确性 ≤0.6 自动记；子点错误不建项；诊断干净只自动解决手动项 |
| **feynman_questions** | topic_id(FK, CASCADE, index), question, dimension, node_id, status(open/resolved, index；忽略直接删行), created_at, updated_at | 问题队列：诊断器产出的候选追问（题面去重，open 上限 60）；用户可忽略（删行）/已解决/重开，房间不再追着问 |
| **feynman_rubric_evidence** | topic_id(FK, CASCADE), message_id(FK, CASCADE), node_id, dimension, score, evidence, judge_reason, missing(JSON), follow_up(JSON), confidence, rubric_version, created_at | 一轮 × 一维一行；`evidence` 必须是本轮原话（`_grounded`）；稳定值不落库，读取时按 `created_at` 现算棘轮 |
| **study_bucket** | user_id(index), day(Date, index), bucket_key(String80), label(String200), seconds(Integer)；唯一 (user_id, day, bucket_key) | 学习时长的唯一落点：一张按板块聚合的 hashmap。bucket_key 白名单见 `api/study.py`；label 由客户端写，服务端不解析；重复进入 / 多段会话累加，单次 ≤120 秒 |

## 设计原则

1. **core/ui 分离** — 业务逻辑与 UI 解耦，core 层零 DOM 依赖。
2. **API 客户端接口化** — `interface HttpClient` 可替换适配器。
3. **状态管理独立** — Zustand 纯逻辑，store 只暴露 async action。
4. **表单通用化** — `SectionForm.tsx` 统一 8 种区块 / single+array / 6 种 field type。
5. **AI fallback 降级** — DeepSeek 不可用时返回兜底数据，不阻断主流程。
6. **SSE 流式** — 润色 / 答疑 / 费曼逐 token 渲染，支持 AbortController。
7. **PDF 导入 → AI 解析** — 结构化 sections + 旧格式迁移。
8. **评审管线** — 只有 critical 才重写（棘轮回滚）；生成始终由原生成器执行；失败放行。
9. **代码能判的不问 AI** — 树容量、计划覆盖率等用代码闸门；评审只判「写得好不好」。
10. **创建 / AI 动作走 `singleFlight`** — 见「跨模块硬约束」。

## Karpathy 编码规则

基于 Andrej Karpathy 的 AI 编程行为准则。

### 1. 先思考再编码 — 明确假设；歧义时呈现多解；能找到更简单方案就反驳；困惑时停下来问。

### 2. 简洁至上 — 不做需求外功能；不为一次性场景建抽象；不搞没要求的「灵活可配置」；不为不可能的场景写错误处理；200 行能改成 50 行就改。**检验标准**：资深工程师会觉得这过于复杂吗？

### 3. 精准手术 — 不改无关代码 / 注释 / 格式；不重构没坏的东西；匹配现有风格；无关死代码只提一句；只清理自己改动产生的未用导入 / 变量。

### 4. 目标驱动 — 「添加验证」= 先写失败测试再让它通过；多步任务先陈述计划与验证标准；告诉 AI「成功标准」，不是「怎么做」。

### 5. 可扩展优先（No Hardcoding）— 判断标准是「要改的时候得动几处」：
- **会变的值不许散落**：阈值、档位、来源、优先级、比例、题型集中成一处（端口、字体、`proficiency` 默认值都吃过亏）。
- **会变的行为留接缝**：新增证据来源 / 题型 / 档位 = 加一个分支 / 函数，不是重写调用链。
- **可扩展 ≠ 过度设计**：只给能预见的下一样东西留缝；预见不到的就地写死。
- **不许两处各写一份规则**：共享来源，或注释写明「另一份在 X」。
- **接口参数留余地**：先想将来要不要「一组值」，单个 id → id 列表是破坏性变更。

## UI 设计规范

采用 **Airtable DESIGN.md** 风格（详见 DESIGN.md，`npx getdesign@latest add airtable`）。

- **白底黑字**；站内主色蓝 `#1456f0`；**绿色只用于掌握 / 水位，不铺界面元素**；按钮 / 链接 / 选中态该是什么色就是什么色。
- **首页（登录页）朴素 SaaS**：白底 + 极淡蓝灰径向渐变；左右两栏（左：胶囊标签 + 黑体大标题（蓝强调 + 橙色手绘下划线）+ 灰正文 + 2×2 hairline 特性卡；右：表单卡）。不放注册 / 登录 CTA 行；手机上下堆叠；不用照片 / 衬线 / 标语。
- **全扁平**：卡片用 `border` 替代阴影；**全 pill 按钮**；数据表格走 Airtable 风。
- **品牌**：职树 / **Sprout**（英文小号大写字母，中文下方；标记 `SproutMark.tsx`）。
- **可访问性**：状态不能只靠颜色，配文字 / 形状。

CSS Token（Tailwind v4 `@theme`）：

| 组 | Tokens |
|---|---|
| Surface | canvas `#ffffff`, surface `#f7f7f7`, hairline `#e5e5e5` |
| Text | ink `#171717`, charcoal `#404040`, slate `#737373`, muted `#a3a3a3` |
| Brand | blue `#1456f0`, blue-light `#eef3ff`, green `#0f7b6c`, amber `#9a5b0b` |

组件规则：

| 组件 | 样式 |
|---|---|
| 主按钮 | `bg-blue text-white rounded-full px-5 py-2 font-semibold text-sm` |
| 次按钮 | `bg-transparent text-ink border border-hairline rounded-full px-5 py-2` |
| 卡片 | `bg-canvas rounded-xl border border-hairline p-6` |
| 特色卡片 | `bg-blue text-white rounded-[32px] p-8` |
| 输入框 | `bg-canvas border border-hairline rounded-lg px-3 py-2` |
| 表格 | `border border-hairline rounded-lg overflow-hidden` |
| Tab | `bg-surface rounded-full p-1`，选中 `bg-canvas shadow-sm` |

## 测试体系

详见 `tests/TEST_PLAN.md`。当前 **647 tests**（后端 397 + 前端 234 + E2E 16）。覆盖盲区见 `问题单.xlsx` 的 COV-x 行。

```bash
# 后端（项目根目录，先激活 venv）
cd backend && source venv/Scripts/activate && python -m pytest tests/ -v

# 前端单元 / E2E
cd frontend && npx vitest run
cd frontend && npm run test:e2e        # 需先启动前后端
cd frontend && npm run test:e2e:ui

# AI 评测（backend/；--dry-run 不调模型）
python scripts/run_eval.py --suite all --dry-run
python scripts/run_eval.py --suite feynman --judge --repeat 3
python scripts/run_eval.py --suite safety --suite degraded
python scripts/run_eval.py --suite polish --min case_pass_rate=0.8
```

测试层级：P0 冒烟（核心 API / 简历 CRUD / 模板 / Store）；P1 回归（边界、loading、级联、编码）；P2 边界（特殊字符、大文本、空状态、旧格式迁移）。

**E2E 数据清理（硬要求）**：

- 每个用例自己创建、自己删除；用例之间不共享数据；名称带时间戳。
- **删完必须等 DELETE 返回并断言 204**：只断言卡片消失会在元素 detach 瞬间通过，在途请求被掐断，数据留在库里。
- **别跟 React 渲染抢跑**：`fill` 后立刻 dispatch 事件会跑在旧闭包上；中间插一个可见状态断言。

```bash
# 手动清理残留 E2E 数据
curl -s http://localhost:8001/api/skills | python -c "import json,sys; [print(s['id'],s['name']) for s in json.load(sys.stdin) if 'E2E' in s['name']]"
curl -s http://localhost:8001/api/resumes | python -c "import json,sys; [print(r['id'],r['title']) for r in json.load(sys.stdin) if 'E2E' in r['title']]"
```

## 开发工作流

1. 读架构，定位影响范围。
2. 先写测试用例（TDD）。
3. 实现到测试变绿。
4. 重启 dev server 验证功能（别信 `--reload`）。
5. **归档**：更新 `tests/TEST_PLAN.md`；缺陷 / 技术债回填 `问题单.xlsx`（`python issues.py update <编号> ...`）；变更写 `design/2026-11-26 项目变更与决策归档.md`。**CLAUDE.md 只改规范，不记流水账。**

问题单（`issues.py`，需本地 venv 的 openpyxl，**不进 requirements.txt**）：

```bash
python issues.py list · list --status 待处理
python issues.py add --module 技能库 --problem "..."
python issues.py update 25 --status 已修复 --commit 1c42309 --fixed 2026-10-14 --tested 是
```

## 已知缺口

详见归档文档「未完成 / 已知缺口」。当前主要有：学习第一期两条（面试题深链提示、费曼未测单元高亮）、技能模块仪表盘（⑨）、多实例部署前的 Redis 化（限流 / 任务 / 单飞锁）。

## Docker 部署

```bash
cp .env.example backend/.env
docker compose up -d          # postgres + backend + frontend
# http://localhost
docker compose logs -f
docker compose down
```

| 文件 | 用途 |
|---|---|
| `docker-compose.yml` | postgres + backend + frontend |
| `backend/Dockerfile` | Python 3.11-slim + uvicorn |
| `frontend/Dockerfile` | Node 20 build → Nginx alpine |
| `frontend/nginx.conf` | SPA fallback + `/api` 代理 + SSE 不缓冲 + 安全头 / 限流 |
| `.env.example` | 环境变量模板 |

- `postgres:16-alpine`，数据在 `pg-data` 卷；backend 等 `pg_isready`。
- `DATABASE_URL` 默认 `postgresql+asyncpg://resumeapp:resumeapp@postgres:5432/resume_app`；生产务必改密码并同步 URL。
- `5432:5432` 只服务本地开发；公网服务器删掉该映射。
- 本地：`docker compose up -d postgres` → `cd backend && venv/Scripts/python.exe -m uvicorn app.main:app --port 8001`。
- SQLite 迁移：`scripts/migrate_sqlite_to_pg.py`（目标库非空会拒绝，`--force` 覆盖）。
- 备份：`docker compose exec postgres pg_dump -U resumeapp resume_app > backup.sql`。
- 不要再挂 `resume-data` 卷（SQLite 时代产物）。
- **构建提速**：两个 Dockerfile 都走国内镜像（npm → npmmirror / pip → 清华 TUNA）+ BuildKit cache mount。**别在服务器跑 `docker builder prune` / `docker system prune -a`**（会清光构建缓存，下次全量重下）。

**Umami 流量统计**：

- 镜像必须 `ghcr.nju.edu.cn/umami-software/umami:postgresql-latest`（官方域名 403 / ghcr.io 国内断连）。
- 复用同一 postgres 的独立 `umami` 库；面板 `:3001`，初始 `admin / umami`（立刻改）。
- 站点「职树 Sprout」，`data-website-id=af7e413a-2b92-4437-aa5d-96497884bda5`；采集脚本在 `frontend/index.html`，上线后换公网地址。
- **Umami 过滤爬虫 UA**：Playwright 默认 `HeadlessChrome` 永远是 0，验证要用真实 UA。

## 识图能力

底层模型**不具备原生识图能力**。遇到图片时不要用 Read 看图，改用：

```
vision "<图片路径>" "用中文描述这张图片"     # 本地
vision --url "<链接>" "用中文描述这张图片"   # 网络
vision-paste "用中文描述这张图片"            # 剪贴板（Win+Shift+S 截图后）
```

触发：用户给图片路径 / URL；消息出现 `[Unsupported Image]` 或 "Saved attachments:"；要求分析图片。

配置：项目根 `.env` 的 `DASHSCOPE_API_KEY` + `VISION_MODEL`（当前 `qwen3.5-omni-plus`）；脚本在 `~/.claude/skills/vision/`。
