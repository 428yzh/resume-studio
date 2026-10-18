# TEST_PLAN.md — 简历管理应用测试计划

## 测试层级

| 层 | 策略 |
|----|------|
| P0 冒烟 | 核心 API 流程、简历 CRUD、模板加载、Store 基础 |
| P1 回归 | 编码兼容、边界条件、loading 状态、级联操作 |
| P2 边界 | 特殊字符、大文本、空状态 |

## 测试目录结构

```
tests/
├── TEST_PLAN.md
├── backend/
│   ├── conftest.py
│   ├── test_health.py
│   ├── test_resumes.py
│   ├── test_templates.py
│   ├── test_jd_analysis.py
│   ├── test_skills.py
│   ├── test_ai_service.py
│   ├── test_jobs.py
│   ├── test_feynman.py
│   ├── test_feynman_problems.py
│   └── test_review_pipeline.py
└── frontend/
    ├── test_api_client.ts
    ├── test_models.ts
    ├── test_resume_store.ts
    ├── test_skill_store.ts
    ├── test_job_store.ts
    ├── test_highlights.ts
    ├── feynman_store.test.ts
    └── e2e/
        ├── resume.spec.ts
        └── jd_analysis.spec.ts
```

## 后端测试用例

### TC-HEALTH 系列
- TC-HEALTH-001: GET /health 返回 200 + 状态 ok

### TC-RESUME 系列
- TC-RESUME-001: POST /api/resumes 创建简历
- TC-RESUME-002: GET /api/resumes 列出简历
- TC-RESUME-003: GET /api/resumes/:id 获取详情
- TC-RESUME-004: PUT /api/resumes/:id 更新简历
- TC-RESUME-005: DELETE /api/resumes/:id 删除简历
- TC-RESUME-006: POST /api/resumes/:id/export 导出 PDF
- TC-RESUME-007: `normalize_date` 日期归一 —— `2020年6月15日 / 2020年6月 / 2020.6 / 2020/6 / 2020-6 / 2020` 等写法都变 `YYYY-MM-DD`（缺项补 01）；`2019-2020` 这种年份区间原样保留不编造
- TC-RESUME-008: 归一作用到 experience / education / certifications 的日期字段；「至今」→ end_date 清空 + `current: true`

### TC-TEMPLATE 系列
- TC-TEMPLATE-001: GET /api/templates 列出模板
- TC-TEMPLATE-002: GET /api/templates/:id 获取模板详情
- TC-TEMPLATE-003: 种子模板的 section key 必须是前端的 canonical key 集合（回归：seed 曾用 `certificates`/`portfolio`，前端只认 `certifications`/`projects` → 切模板后区块有标题无字段）
- TC-TEMPLATE-004: `migrate_template_section_keys` 把老库的旧 key 改写成 canonical，且幂等（跑第二遍不动）

### TC-JD 系列
- TC-JD-001: POST /api/jd/analyze 分析 JD
- TC-JD-002: GET /api/jd/analyses 列出分析记录
- TC-JD-003: GET /api/jd/analyses/:id 获取分析详情
- TC-JD-004: POST /api/jd/analyze-image 未上传文件返回 422
- TC-JD-005: POST /api/jd/analyze-image 非图片文件返回 400
- TC-JD-006: POST /api/jd/analyze-image 空白图片 OCR 失败返回 400
- TC-JD-007: PUT /api/jd/analyses/:id 重命名 title 真正落库（回归：title 由 analysis_result 派生，非独立列）
- TC-JD-008: PUT /api/jd/analyses/:id 不存在的记录返回 404
- TC-JD-009: 出题带 jd_analysis_id → prompt 拿到 JD 的**内容**（岗位 + 技术栈（含 required_level）+ 原文截断）；题目落 jd_analysis_id，JD 详情按它筛得到（回归：曾经只把 id 这个数字拼进 prompt，「JD 专属题」= 普通题挂外键）

### TC-SKILL 系列
- TC-SKILL-001: POST /api/skills 创建技能
- TC-SKILL-001b: 不带 proficiency 创建 → NULL（未表态），不是 0
- TC-SKILL-002: GET /api/skills 列出技能
- TC-SKILL-003: PUT /api/skills/:id 更新技能
- TC-SKILL-004: DELETE /api/skills/:id 删除技能
- TC-SKILL-005: 同名技能不允许重复 —— 归一化（去空白 + 忽略大小写）后命中返回 409，列表不新增
- TC-SKILL-006: `POST /api/skills/bulk` 批量导入 —— 已有的跳过不报错（返回 `{created, skipped}`），批内同名只建一条

### TC-NOTE 系列（笔记搬服务端，test_skills.py）
- TC-NOTE-001: 存了能原样读回来（中文不坏）；没存过是空列表
- TC-NOTE-002: 同一块内容是**覆盖**不追加（自动保存每次落库不该攒副本）；换一块是新增
- TC-NOTE-003: 删技能笔记跟着走 —— 直接数表验证 FK 级联（走端点会「技能不存在也返回空列表」，测不出来）

### TC-GRAPH 系列（知识图谱，test_knowledge_graph.py）
- TC-GRAPH-001: 合格树通过校验（4 顶层 × 4 子 = 20 节点）
- TC-GRAPH-002: 顶层节点数越界（<4 或 >6）被拦
- TC-GRAPH-003: 子节点数越界（每节点 1 个）被拦
- TC-GRAPH-004: **超过 3 层被拦**（父节点累加会算错，结论 13/14）
- TC-GRAPH-005: 每层合法但总量超标（124 节点）被拦
- TC-GRAPH-006: children 写成 null/字符串时计数不炸
- TC-GRAPH-007: id 按位分配（1 / 1.2 / 1.2.3），分数落点要稳
- TC-GRAPH-008: 三层 id 嵌套
- TC-GRAPH-009: title 去空格 + 丢弃非 dict 的 children
- TC-GRAPH-010: 端点往返 —— 未生成返回 null / 生成后落库可读 / 中文标题原样 / 不存在 404
- TC-GRAPH-011: 空图谱不落库（失败态不污染持久化）

### TC-PLAN 系列（学习计划 = 图谱切分，结论 8/9）
- TC-PLAN-001: 覆盖完整通过 —— 一一对应 / 合并成更少单元（了解档）都合法
- TC-PLAN-002: **漏掉顶层节点被拦**（那块知识永远不会被安排学）
- TC-PLAN-003: 多个单元重复覆盖同一节点被拦
- TC-PLAN-004: 引用子节点 id（"1.2"）被拦 —— 会让分数落点错位
- TC-PLAN-005: 空 node_ids / 非 dict 的 step 不炸
- TC-PLAN-006: `_render_graph_for_prompt` 带 id 缩进渲染（切分依据是 id，id 必须进 prompt）
- TC-PLAN-007: 端点 —— 无图谱 409；有图谱时把树传给切分函数并落库

### TC-BLOCK 系列（单元的内容边界，结论 10）
- TC-BLOCK-001: `_find_nodes` 命中顶层节点时连子树一起取（单元概述要讲的是整块）
- TC-BLOCK-002: 多个 id 按图谱顺序返回，不按入参顺序（了解档合并单元）
- TC-BLOCK-003: 能在第二层命中（深入讲解入口传的是子节点 id）
- TC-BLOCK-004: 找不到返回空数组；非 dict 节点不炸
- TC-BLOCK-005: 端点自己从技能图谱取块（前端只报 id）—— 缩进/id 顺序正确；不报 id 时 `graph_block` 为空，退回自由发挥

### TC-SCORE 系列（分数落回图谱节点 ⑥，test_scoring.py）
- TC-SCORE-001: 叶子节点的分 = 答过的题的 0-100 平均
- TC-SCORE-002: 设计稿算例 —— 六个顶层块 30/70/90/15/40/20 → 技能级 44；子节点全满分 → 父节点满分
- TC-SCORE-003: 未测的子节点不摊进平均、不显示为 0（「没学过」≠「学得差」）
- TC-SCORE-004: 子节点全没测 → 退回父节点自己的直接证据（单元级出题的落点不能丢）
- TC-SCORE-005: 全没测 → 全是 None（界面画虚线，不是 0 分）
- TC-SCORE-006: 三层自下而上累加；`round` 取偶（52.5 → 52）
- TC-SCORE-007: 出题报单元块 → 块（带 id）进 prompt，AI 标的 node_id 落库，编的 id 清空
- TC-SCORE-008: 答完一对错 → GET 图谱带分（未测 null）；**按 skill_id 筛题不再永远为空**（回归：`LIKE '%"id"%'` 查数字 JSON 数组匹配不到）
- TC-SCORE-009: 普通刷题不带节点 → node_id 空，不落分
- TC-SCORE-010: 技能没有图谱却报了 node_ids → 不炸、块为空、id 清空
- TC-SCORE-011: 跨来源取最深那条不平均（费曼 > 刷题 > 笔记），同来源内才平均
- TC-SCORE-012: 列表/PUT/POST 响应带 `graph_summary`（卡片正面 4.1 的数字全部来自服务端这一份）—— coverage 只数**直接证据**（`own`）：父节点的分是子节点算上来的，不算被测过，否则覆盖率虚高；单元数取学习计划；没图谱 → `graph_summary` 为 None
- TC-SCORE-013: 交卷时 AI 评分挂掉 → `ai_score` 存 null（未测≠0）—— 回归：曾存 0，把「没评到」冒充成「AI 判了 0 分」
- TC-SCORE-014: 多选题 AI 写的 `"A, C"`（带空格）→ 用户 `"C,A"` 仍判对（选项字母归一化后集合比对；生成 prompt 也补了 multi_choice 返回示例 + 无空格约束）

### TC-SESSION 系列（答题场次 CRUD，test_quiz_sessions.py）
- TC-SESSION-001: 创建场次 201 —— mode / question_ids / 题量 / in_progress
- TC-SESSION-002: 列表返回全部场次；`?mode=` / `?status=` 各自生效
- TC-SESSION-003: 详情带题目与作答；交卷后能读到判分结果
- TC-SESSION-004: 不存在的场次详情 → 404
- TC-SESSION-005: **删除场次 204，作答记录级联删除**（GAP-1：场次原先只能看不能删）
- TC-SESSION-006: 删除不存在的场次 → 404

### TC-ASSESS 系列（技能初测，test_assessment.py；AI 出题全部 monkeypatch）
- 单元 = 图谱顶层节点；12 题（8 单选 + 4 多选）逐单元出题，服务端把 `node_id` 盖成顶层单元 id；单元分只统计本场作答
- TC-ASSESS-001: 一键建场 —— 4 单元各 3 题，总数 12，node_id 全落在顶层
- TC-ASSESS-002: 全对交卷 → 每单元 100、场次 100
- TC-ASSESS-003: 混合正确 → 单元分 = 本单元平均，场次分按总题数加权
- TC-ASSESS-004: 本场隔离 —— 旧刷题证据不污染初测单元分（工作台现算仍按历史算，口径不同）
- TC-ASSESS-005: 没有图谱 → 409，不调 AI、不建场次
- TC-ASSESS-006: 技能不存在 → 404
- TC-ASSESS-007: AI 全降级 → 503，且不落题目/场次
- TC-ASSESS-008: 某单元 0 题 → 照常建场，该单元「未测」
- TC-ASSESS-009: 问答题/坏选项/坏答案被丢弃，超量裁剪，node_id 被服务端盖成单元 id
- TC-ASSESS-010: 分配函数恒为 8+4；单元多于 12 时后面的单元为 0
- TC-ASSESS-011: 部分作答只算已答；非 assessment 场次 `unit_scores=null`
- TC-ASSESS-012: 删技能后历史场次仍可看，单元分与回工作台不可用

### TC-MI 系列（模拟面试 6 个端点，test_mock_interview.py；AI 函数全部 monkeypatch）
- TC-MI-001: 创建面试 201，AI 流式片段拼成开场白后落库（question_type=opening）
- TC-MI-002: 关联 JD 时补全岗位/公司，技术栈 + 核心要求拼进 AI 语境
- TC-MI-003: AI 异常/空输出 → 仍 201，开场白用兜底文案
- TC-MI-004: 作答校验 —— 不存在 404 / 已结束 400 / 空回答 400
- TC-MI-005: SSE 事件顺序 evaluation → difficulty_change → response×N → done；评分写进用户消息 metadata、AI 回复落库、难度写回会话
- TC-MI-006: 评估与流式都挂 → 按 5 分 + 兜底回复降级，done 照常发
- TC-MI-007: 列表按消息数算轮次（msg_count//2），`?status=` 过滤生效
- TC-MI-008: 不存在的面试详情 → 404
- TC-MI-009: 删除面试返回 ok，消息级联删除；再删 → 404
- TC-MI-010: 结束面试生成综合评价 + closing 消息；重复结束 400 / 不存在 404

### TC-AI 系列（/api/ai 润色与康奈尔提示，test_ai_endpoints.py）
- TC-AI-001: 全文润色返回 `{result}`，参数原样透传
- TC-AI-002: 服务层异常 → 500，detail 带「AI 润色失败」前缀与原始错误
- TC-AI-003: 流式润色把服务层 chunk 包成 `data:` 事件逐条下发
- TC-AI-004: 流式润色异常不中断连接，发一条 `{content:"", error, done:true}`
- TC-AI-005: 康奈尔提示返回服务层结果，参数透传
- TC-AI-006: 康奈尔提示异常 → 500

### TC-AUDIT 系列（AI 审计日志 + 防注入，test_ai_audit.py）
- TC-AUDIT-001: 一次调用落一行 —— feature/status/token/全文 response；L1 加固（system 声明 + `<user_input>` 包裹）
- TC-AUDIT-002: **feature 取调用方函数名**，跳过共同帧（`Agent.call`：图谱/计划/讲解/复盘；`_chat_json`：费曼定级/覆盖度。不跳则全记成共同帧名，等于没打标签）
- TC-AUDIT-003: **duration_ms 单位是毫秒**（曾经又乘了 1000，13 秒的调用记成 13125000）
- TC-AUDIT-004: 调用抛错 → status=error + error 落库
- TC-AUDIT-005: 注入模式命中 → injection=1，内容仍被定界符包裹（数据化，不拦截）
- TC-AUDIT-006: 流式调用消费完才打点，usage 取最后 chunk
- TC-AUDIT-007: 落盘前脱敏邮箱 / 手机号 / 身份证 / API key / Bearer；`chars` 仍按原文长度算（空结果排查信号不被掩码带偏），且脱敏幂等

### TC-JOB 系列（岗位推荐 workflow，test_jobs.py；2026-10-15 重写）
- TC-JOB-001: GET /api/jobs 无数据时返回空列表
- TC-JOB-002: POST /api/jobs/refresh 搜索失败（JobSearchError）→ `status=="error"` + message 可读 + 旧岗位仍在（信封语义，语义反转于旧版「静默保留」）
- TC-JOB-003: POST /api/jobs/refresh 搜索成功 → `status=="ok"` + message 含统计 + 旧行被替换 + posted_at 落库 roundtrip
- TC-JOB-004: GET /api/jobs 返回已缓存岗位（posted_at 缺省为 null）
- TC-JOB-005: build_search_profile 三源合并技能（技能块 + projects[].tech_stack 切分 + 技能库 name；target_position 空则 header.title 兜底；忽略大小写去重；查不到城市/过往职位）
- TC-JOB-005b: build_search_profile 技能上限 PROFILE_MAX_SKILLS
- TC-JOB-006: build_search_profile 三源全空 → 兜底 FALLBACK_POSITION
- TC-JOB-007: _extract_json_array 解析带代码块的 JSON / _clean_job_item 字段白名单校验（title 非空 + url http(s)）
- TC-JOB-008: _extract_json_array 无效输出返回 **None**（与合法 `[]` 严格区分 —— 「失败 vs 真没找到」的钉子）
- TC-JOB-009: classify_posted_at 六分支（today−30 边界 ok / today+1 ok / today+2 unknown / 2014 年 unknown / ISO 带 T ok / 解析失败 unknown），today 固定传参
- TC-JOB-010: filter_and_dedupe —— stale 丢弃、unknown 置 null 保留、归一 url + (title, company) 双键去重、stats 计数准确
- TC-JOB-011: normalize_url（剥 query/fragment、去尾斜杠、host 小写；path 大小写保留）
- TC-JOB-012: 端到端管线（patch `_call_search_api`，混「3天前」/未来日期/40 天前/重复 url → 只留新鲜去重后的）
- TC-JOB-013: 无 key → JobSearchError 且不触网
- TC-JOB-014: 模型输出无 JSON 数组 → JobSearchError（不再静默空列表）
- TC-JOB-015: 模型真返回 `[]` → 端点 `status=="empty"` + 缓存被替换为空
- TC-JOB-016: error 路径 prune 超窗缓存（40 天前行 + NULL 但 created_at 很老行被清，新鲜行保留）
- TC-JOB-017: 海外兜底过滤 —— 纯英文城市名 / 海外城市与国家名（新加坡、东京、美国·旧金山）丢弃；城市为空不猜、保留；`stats.overseas` 计数

### TC-FEYN 系列（费曼教学 · 数字学生）
- TC-FEYN-001: clamp_level 上升最多 +1（禁跳级，L5 需先到 L4）
- TC-FEYN-002: clamp_level 下降最多 -1（发现错误回落）
- TC-FEYN-003: apply_budget 广度/深度追问扣预算
- TC-FEYN-004: apply_budget 无预算时不再扣减
- TC-FEYN-005: resolve_action 动作与等级对齐
- TC-FEYN-006: resolve_action 等级钳制后动作回退默认
- TC-FEYN-007: resolve_action 预算用尽退化为重构/完成
- TC-FEYN-008: POST /api/feynman/topics 创建房间（level=1, 预算=2）
- TC-FEYN-009: GET /api/feynman/topics 房间列表
- TC-FEYN-010: GET /api/feynman/topics/:id 房间详情
- TC-FEYN-011: DELETE /api/feynman/topics/:id 删除房间
- TC-FEYN-012: POST message SSE 定级 + 流式回复，AI 消息带等级徽章
- TC-FEYN-013: POST message 等级钳制（提议跳级被限）
- TC-FEYN-014: POST message 广度追问消耗预算
- TC-FEYN-015: POST message AI 不可用降级（等级不假装提升）
- TC-FEYN-016: POST /report 生成 pptx + 房间转 completed
- TC-FEYN-017: 讲错 → 强制降级 + correction 动作 + 记薄弱点（不耗预算）
- TC-FEYN-018: 达 L5 → depth_question 消耗深度预算
- TC-FEYN-019: POST /problems 手动添加问题（open）
- TC-FEYN-020: POST /problems 空 content → 400 / 房间不存在 → 404
- TC-FEYN-021: PUT /problems/:id 标记解决（resolved_at 写入）/ 重开（清空）
- TC-FEYN-022: PUT /problems/:id 非法 status → 400 / 不存在 → 404
- TC-FEYN-023: DELETE /topics/:id 级联删除问题；列表 has_problems 标记；详情含 problems
- TC-FEYN-024: POST message 零卡点轮自动解决 open 问题；有 blind_spot 时保留
- TC-FEYN-025: level_from_coverage 分档（0→L1 / 2-5→L2 / 3-5→L3 / 4-5→L4 / 5-5→L5；total=0 → L1）
- TC-FEYN-026: sanitize_covered 只认点单里的 id，按点单顺序去重（AI 编的 id 一律清掉）
- TC-FEYN-027: **覆盖度驱动等级 + 无进展冻结** —— 覆盖率涨了才动等级（提议 L5 也被禁跳级钳到 +1）；覆盖集合没变的轮次等级原地不动（根治「每说一句就升一级」）
- TC-FEYN-028: 技能无图谱 → 点单为空，退回旧的「AI 提级」路径（老房间零破坏）
- TC-FEYN-029: 报告携带未覆盖知识点（进 PPT 薄弱点页，指向下一步）
- TC-FEYN-030: AI 判定不可用的轮次（`_coverage_fallback`）→ 累计覆盖/等级原地不动，未解决问题不被清 —— 回归：兜底曾返回 `covered: []`，一次 AI 抖动清空覆盖、等级按「0/4 覆盖」拉回，且 error/blind_spot 全空被当「零卡点」把未解决问题全自动解决
- TC-STORE-FEYN-001: FeynmanStore fetchTopics 加载列表
- TC-STORE-FEYN-002: FeynmanStore createTopic 创建房间
- TC-STORE-FEYN-003: FeynmanStore deleteTopic 删除房间
- TC-STORE-FEYN-004: FeynmanStore fetchTopic 加载详情
- TC-STORE-FEYN-005: FeynmanStore sendMessage SSE 定级流式（含失败态 / 无 done 帧收尾 / 房间隔离）—— 流结束没收到 done 帧也要复位 `isStreaming`（曾永久卡流式态，下一条发不出去），半截回复留成 AI 消息
- TC-STORE-FEYN-006: FeynmanStore addProblem 手动添加问题
- TC-STORE-FEYN-007: FeynmanStore setProblemStatus 标记解决 / 重开

### TC-AUTH 系列（账号体系，test_auth.py；真实走注册登录，不覆盖 get_current_user）
- TC-AUTH-001: 注册 201 + `rp_session` Cookie（HttpOnly / SameSite=Lax / Max-Age）
- TC-AUTH-002: `INVITE_CODES` 为空 → 注册关闭 403
- TC-AUTH-003: 邀请码错误 → 403
- TC-AUTH-004: 重复邮箱（大小写不同）→ 409
- TC-AUTH-005: 参数校验（邮箱格式 / 密码长度）；邮箱 strip + 小写入库
- TC-AUTH-006: 登录成功下发 Cookie；错密码与未知邮箱同为 401「邮箱或密码错误」（未知邮箱也跑 dummy scrypt，防时序探测）
- TC-AUTH-007: 无 Cookie 访问 `/api/auth/me` 与业务端点 → 401，`/health` 仍 200
- TC-AUTH-008: 登出删会话行，Cookie 再用 → 401
- TC-AUTH-009: 过期会话 → 401
- TC-AUTH-010: 登录限流 10 次/分 → 429 + Retry-After
- TC-AUTH-011: CSRF Origin 校验 —— 跨源 POST 403；无 Origin 放行
- TC-AUTH-012: `X-Extension-Token` 只对 `/api/jd/from-boss`、`/api/jd/by-url/summary` 生效，落到首个用户；其他端点仍 401
- TC-AUTH-013: scrypt 哈希 roundtrip / 坏格式返回 False / 同密码不同盐
- TC-AUTH-014: `_ensure_user_columns` 幂等（老库补 8 张表的 user_id + 索引）
- TC-AUTH-015: 库里存的不是明文密码

### TC-USER 系列（多租户数据隔离，test_user_isolation.py）
- TC-USER-001: 首个注册用户接管 8 张根表所有 `user_id IS NULL` 的存量行；`templates` 不动
- TC-USER-002: 第二个用户不接管 NULL 行
- TC-USER-003: 简历跨用户 get/put/delete → 404，列表不可见
- TC-USER-004: JD 跨用户 → 404/列表不可见；by-url 按用户去重
- TC-USER-005: JD 关联 `resume_id` 必须属于本人
- TC-USER-006: 技能跨用户读写 → 404；子路由（资源/面试题/笔记/图谱/计划）同样校验归属
- TC-USER-007: 同名技能两人可各自创建（查重按用户）
- TC-USER-008: 别人的答题记录不进我的图谱分（`_node_evidence` 按 user 过滤）
- TC-USER-009: `explain-topic` 传别人的 skill_id → 404（不被 500 吞掉）
- TC-USER-010: 题目跨用户 → 404；列表不可见
- TC-USER-011: 场次创建时逐个校验 `question_ids` 归属；跨用户场次 → 404
- TC-USER-012: 模拟面试跨用户 → 404
- TC-USER-013: 费曼房间跨用户 → 404
- TC-USER-014: 岗位缓存按用户隔离；A 刷新不清 B 的缓存
- TC-USER-015: bulk 导入的同名跳过也按用户判定

### TC-EMAIL 系列（邮箱验证 / 找回密码，test_email_auth.py；SMTP 函数 monkeypatch 成捕获列表）
- TC-EMAIL-001: 注册后发验证信（token 落 `auth_tokens`）
- TC-EMAIL-002: 验证一次性 —— 第一次 200 置 `email_verified_at`，再用同 token 400
- TC-EMAIL-003: 未配 SMTP → 不发信也不落 token，注册照常
- TC-EMAIL-004: 过期验证 token → 400
- TC-EMAIL-005: 重发验证信换新 token；已验证时幂等不重发
- TC-EMAIL-006: 重发限流 3 次/10 分钟 → 429
- TC-EMAIL-007: 未配 SMTP 时重发 → 503（明确报错，不静默）
- TC-EMAIL-008: 忘记密码对未知邮箱同样 200 同文案，且不发信（防枚举）
- TC-EMAIL-009: 忘记 → 重置全流程：旧密码 401 / 新密码 200 / 顺带标记邮箱已验证 / 同 token 再用 400
- TC-EMAIL-010: 未配 SMTP 时忘记密码不发信不落 token
- TC-EMAIL-011: 忘记密码限流 3 次/15 分钟 → 429
- TC-EMAIL-012: 过期重置 token → 400
- TC-EMAIL-013: 重置密码短于 8 位 → 422
- TC-EMAIL-014: 假 token 验证 → 400；`/me` 回显 `email_verified`

### TC-STORE-USER 系列（AI 缓存 / 步骤勾选 / 漂浮便签，test_user_storage.py）
- TC-STORE-001: AI 缓存 PUT/GET 往返、同 key 覆盖
- TC-STORE-002: 删缓存；删不存在的 key 不报错
- TC-STORE-003: 缓存按用户隔离 —— 同 key 两人各一份，A 删不影响 B
- TC-STORE-004: 缓存上限 —— value > 200KB → 413，key > 256 字符 → 422
- TC-STORE-005: 步骤勾选 toggle 幂等；取消勾选从列表移除
- TC-STORE-006: 跨用户改进度 → 404
- TC-STORE-007: 库里 `completed_units` 是坏 JSON → 当空列表
- TC-STORE-008: 便签与 Cornell 笔记同存互不覆盖；只存便签会建行且 cornell 为空串
- TC-STORE-009: 跨用户读写笔记 → 404

## 前端测试用例

### TC-MODEL 系列
- TC-MODEL-001: Resume 接口结构正确
- TC-MODEL-002: Template 接口结构正确
- TC-MODEL-003: Skill 接口结构正确
- TC-MODEL-004: JDAnalysis 接口结构正确
- TC-MODEL-005: `findNodes` 从图谱取单元分到的那块 —— 带子树 / 按图谱顺序 / 二层命中 / 找不到是空数组（镜像后端 `_find_nodes`）
- TC-MODEL-006: `unitKeyOf` 笔记归属键 —— 有节点 id 用 `"4,5"` / `"2"`，老计划退回 `"step7"`（前后端同一个约定）

### TC-REV 系列（多 Agent 评审管线，test_review_pipeline.py）
- TC-REV-001: 三个生产生成入口（技能面试题 / 学习计划 / 知识点讲解）都必须传 `max_rounds=1` —— 回归：曾全部没传，`review_pipeline` 默认 0 = 评审不过也不重试，「反馈注入重写 + 棘轮回滚」在生产从未跑过
- TC-REV-002: `generate_skill_questions`（JD 技能点击出题）—— 无 key 兜底带「AI 服务未配置」标记（前端 `hasUnavailableField` 认它）；难度别名归一（简单/中等/困难 → easy/medium/hard）、按 easy→medium→hard 排序、脏难度值落 medium
- TC-REV-003: 兜底 JSON 解析容忍尾随逗号 —— 严格解析失败后才去 `,"}` / `,"]`（字符串值里合法的 `,}` 不受影响）；`generate_skill_questions` 拿到带尾随逗号的生成结果不得静默变空题列表（2026-10-15 实测：8 处 `,"}` → `questions=[]` → 前端「没生成出题目」）

### TC-CHAT 系列（问一问 · 每单元会话，test_skill_chat.py —— 由 TC-REVIEW 改写，2026-10-10）
> 复盘并入开场（结论 5）：打开 = `messages: []` 的特殊请求，AI 先读笔记做轻点评 + 指不足，不判分、不落库（结论 27 不变）。
> 结构化的 level/gaps 输出随 JSON 单包协议一起删（格式一漂全丢，实证见会议记录）；改成对话后没有 JSON 可漂。
> SSE 事件：`{content, done}` 逐字块，收尾 `{content: "", done: true}`；失败在收尾事件带 `error`。
- TC-CHAT-001: 开场（`messages: []`）→ SSE 流；交给 AI 的是【技能备注】+【这块的图谱（带 id）】+【笔记三栏原文】，块外的节点不进内容边界
- TC-CHAT-002: 这块没写过笔记 → 400（门槛保持：不拿空笔记去烧 AI 调用）
- TC-CHAT-003: 技能不存在 → 404
- TC-CHAT-004: 语境实时（结论 10）—— 两轮之间把笔记改成新内容，第二轮 prompt 用的是新笔记原文
- TC-CHAT-005: 对话历史进 prompt（`ai`→`assistant` 映射）；超上限只带最近 `_CHAT_HISTORY_LIMIT` 条
- TC-CHAT-006: 老计划（`step7`，没有图谱）也能问，块为空串、不炸
- TC-CHAT-007: AI 不可用 → 仍 200 SSE，收尾事件带 `error`（不编内容、不是 500）
- TC-CHAT-008: 流中途异常 → 已吐出的 chunk 保留 + 补一个 `error` 事件（前端据此保留半截文字，结论 19）
- TC-CHAT-009: `_render_cornell` —— 三栏拆开带栏名（空栏不占位，别让 AI 以为用户写过总结）；解不开的 JSON 原样透传不丢内容

> UI 层（入口两态 + 对话抽屉）无自动化用例：跑一次要真出图谱 + 真学习计划 + 真 AI 开场，塞进 E2E 又慢又要 key。
> 老复盘版已手工验证过一遍（抽屉渲染 L1 徽章 + 思路点评 + 缺口卡片）；问一问版待冒烟：开场轻点评 → 追问 → 中途断流保留半截 → 重试。

### TC-GRAPH-VIZ 系列（知识图谱网状图，knowledge_graph.test.ts）
- TC-GRAPH-VIZ-001: `KnowledgeGraph.layout` 径向布局 —— 节点全摆上、每个节点一根线连回父节点、全落在画布内、空图谱返回空（不引 d3，位置全靠角度算，算歪只会画到画布外、不报错）

### TC-SCORE-VIZ 系列（分数地图，score_map.test.ts）
- TC-SCORE-VIZ-001: `tierOf` 五档边界（≥75 / 50-74 / 25-49 / <25 / null=未测；0 是「测过全错」不是未测）
- TC-SCORE-VIZ-002: `skillTotal` 只数有分的顶层块（未测不按 0 算）；全未测 → null；四块满分 → 100
- TC-SCORE-VIZ-003: `statusOf` 卡片四态（设计 4.1）—— 无图谱/空图谱 → none；覆盖不到一半 → untested（样本太少，先别提分数）；过半覆盖 + 最低块 <25 → gap，≥25 → ok；一块都没测出分（lowest null）→ ok 不误报缺口

> UI 层（掌握度/结构切换、步骤卡「考一考」按钮）无自动化用例：要真图谱 + 真 AI 出题才跑得起来。
> 已用真实 AI 手工跑通一遍（临时技能 → 图谱 5 顶层 → 单元 1 出 3 题挂 1.1/1.2/1.3 →
> 2 对 1 错 → 三个子节点 100/0/100、父节点 67、其余顶层 null）。

### TC-ELAPSED 系列（等待计时器，elapsed_time.test.ts）
- TC-ELAPSED-001: `formatElapsed` 秒/分格式 —— <60 只报秒、≥60 报「M 分 S 秒」（0/59→秒，60→"1 分 0 秒"，61→"1 分 1 秒"，3725→"62 分 5 秒"）

> 计时锚点（`startedAt` = 请求发出时刻，收起再展开不归零）无自动化用例：靠 store/面板处的一行时间戳 + 代码注释约束，手工冒烟。

### TC-SECTION-ORDER 系列（区块自定义顺序，resume_service.test.ts）
- TC-SECTION-ORDER-001: `orderSectionKeys` 没保存过顺序（缺省 / 空数组 / 非数组）→ 原序；按保存顺序重排，没排到的保持原序补在后；保存顺序里已删的 key / 非字符串被忽略（脏数据不能让区块消失）
- TC-SECTION-ORDER-002: `moveSectionKey` 上移/下移一位；首尾越界、key 不存在时原样返回且不改入参
- TC-SECTION-ORDER-003: `getOrderedSections` 尊重 `sections.__order`（自定义顺序优先于模板顺序）

> 顺序只是一个保留键 `sections.__order`（见 `resumeService.ts::SECTION_ORDER_KEY`），后端把它当不透明 JSON 存取，无接口改动。

### TC-DOCX 系列（导出 Word，docx_service.test.ts）
- TC-DOCX-001: 区块 → 通用块（`resumeToDocBlocks`）—— header 独立成姓名/求职意向/联系方式一行；正文区块带小标题；空/坏数据/未知区块不出块也不炸（未填区块不占标题）
- TC-DOCX-002: 经历在职显示「至今」；描述按换行拆段（docx 的 TextRun 不渲染 `\n`，必须拆成独立段落）
- TC-DOCX-003: 技能/语言熟练度翻中文 + 一行顿号连接；教育/项目/证书的日期与补充信息拼 meta
- TC-DOCX-004: 打包真的出 `.docx`（zip 魔数 PK）；空简历走「暂无内容」不炸

> 下载动作（`URL.createObjectURL` + `a.click()`）无自动化用例：浏览器 API，靠手工冒烟。
> docx 走动态 import 独立 chunk（391KB），只点「导出 Word」时才拉取。

### TC-TOUR 系列（首访导览，onboarding.test.ts）
- TC-TOUR-001: 导览注册表（`TOURS`）—— 每个导览步骤非空、每步有标题和正文、同导览内锚点不重复；welcome 首步无锚点（居中欢迎弹）、末步锚在「新建简历」；jd-result 全带锚点
- TC-TOUR-002: 「看过」标记按导览 id 隔离 —— 默认 false；键名固定 `onboarding__tour__{id}`；标记一个导览不影响另一个；旧单键 `onboarding__tour_seen` 只读、只当 welcome 看过（老用户不重弹落地页）；localStorage 抛错时当看过

> 锚点走 `data-tour` 属性，不绑文案（改界面文字不会让导览指错）；`Layout.tsx` 导航项 / `ResumeList.tsx`「新建简历」/ `JDAnalysis.tsx` 结果区四个锚点（jd-import / jd-tech-list / jd-questions / jd-history）挂着，改锚点名要同步 `onboarding.ts`。
> 加一份导览 = `TOURS` 加一个条目 + 页面挂 `<AppTour tourId="新id" />`（「看过」标记自动按 id 隔离）。
> driver.js 装配（400ms 延迟避开入场动画、锚点缺失跳步、`onDestroyed` 记标记、卸载 destroy 防孤儿弹层）在 `AppTour.tsx`，UI 层无单测，由 E2E 覆盖。

### TC-E2E 系列（Playwright，frontend/e2e/*.spec.ts）
- TC-E2E-SKILLS-001（重挂回归，2026-10-08）：触发一次纯本地 state 重渲染（开/关添加表单），断言先前捕获的卡片 DOM 节点 `isConnected` 仍为 true。内联组件定义（组件体内写 `function SkillCard`）会让父级每次重渲染换掉组件类型 → 整张网格卸载重挂 → 卡片入场动画重播 = 「一打字整页刷新」；重挂则旧节点 detach，断言失败。
- TC-E2E-RESUME-001（区块移动，resume.spec.ts）：编辑器里把「教育背景」上移一格 → 列表顺序立刻变 → 保存（等 PUT 200）→ 刷新后顺序仍在（顺序真的落进 `sections.__order`，不是前端临时态）。清理由 describe 的 afterEach API DELETE 兜底
- 坑：`allTextContents()` 不等渲染，刷新后立刻读会读到空数组 —— 用例用 `expect.poll` 等顺序出现
- TC-E2E-TOUR-001（首访导览，onboarding.spec.ts）：全新 context（Playwright 默认无 localStorage）→ 进 `/resumes` 弹「欢迎使用 Resume Pro」→ 关闭 → 标记落 `onboarding__tour__welcome__u{userId}`（按用户隔离）→ 刷新等 900ms 不再弹。jd-result 导览需真跑一次 AI 分析，e2e 无 key（降级壳不置开关）弹不出 → 人工冒烟
- TC-E2E-AUTH-001（auth.spec.ts，未登录 test，不挂 fixtures）：访问 `/resumes` → 被挡到 `/login`
- TC-E2E-AUTH-002：UI 注册（邀请码）→ `/resumes`，右上角显示邮箱 → 退出回 `/login` → 再登录回 `/resumes`
- 登录态：其余 spec 从 `e2e/fixtures.ts` 导入 `test`，auto fixture 注册/登录一次并把会话 Cookie 种进每个新 context（整个进程只登录一次 —— 登录限流 10 次/分，逐用例登录会撞 429）。裸 `fetch` 清理全部换成 `page.request`（共享 Cookie）
- E2E 跑独立库：playwright.config 后端 `DATABASE_URL=.../e2e.db`、`INVITE_CODES=e2e-invite`、`reuseExistingServer: false`（跑之前先停开发后端；复用开发库会让 E2E 账号接管开发数据）
- 坑：导览会盖住整页，且只在落地页 `/resumes` 弹 —— 访问该路径的 spec（navigation / resume）必须 `addInitScript` 预置 scoped 看过键，否则连导航都点不到；断言「不再弹」要先等过 400ms 的延迟窗口，否则「还没弹」会被误当成「不弹了」

### TC-STORE-AUTH 系列（authStore.test.ts）
- TC-STORE-AUTH-001: fetchMe 成功写入 user + initialized；401 置空也置 initialized；并发只发一次请求（StrictMode 双跑）
- TC-STORE-AUTH-002: login / register 写入 user（register 带 invite_code）
- TC-STORE-AUTH-003: logout 调端点、失败也清空 user（随后整页回 /login）
- TC-STORE-AUTH-004: verifyEmail 成功后本地标记已验证；forgotPassword 返回服务端通用文案；resetPassword 发 token + 新密码

### TC-STORE 系列
- TC-STORE-RESUME-001: ResumeStore 创建简历
- TC-STORE-RESUME-002: ResumeStore 更新简历区块
- TC-STORE-RESUME-003: ResumeStore 切换模板
- TC-STORE-SKILL-001: SkillStore 添加技能
- TC-STORE-SKILL-002: SkillStore 更新熟练度
- TC-STORE-SKILL-003: SkillStore 按分类筛选
- TC-STORE-SKILL-004: generateLearningPlan AI 降级返回 → 退回输入表单 + 报错可重试；正常返回 → 设置计划
- TC-STORE-JOB-001: JobStore 读取岗位缓存（fetch 不清 notice —— 它是挂载自动刷新的门控标记）
- TC-STORE-JOB-002: refresh ok 信封 → jobs 替换 + notice=message + error 清空
- TC-STORE-JOB-003: isJobsStale 岗位缓存过期判断
- TC-STORE-JOB-004: refresh error 信封 → error=message、**旧缓存保留**、notice 清空、不抛
- TC-STORE-JOB-005: refresh empty 信封 → jobs 清空 + notice=message
- TC-STORE-JOB-006: refresh 网络失败（信封之外）→ error 有值、jobs 不动、不抛
- TC-STORE-JOB-007: refresh 并发守卫 —— 连续两次调用只发一次请求（StrictMode 双跑回归钉子）
- TC-STORE-CHAT-001: ChatStore open 开场 —— 发 `messages: []`、流式收字落成 AI 消息、opened=true
- TC-STORE-CHAT-002: 已开过的单元再 open **零请求**（每单元单例，点开不重载——结论 2/16）
- TC-STORE-CHAT-003: 每单元隔离 —— `{skill}__{unit}` 两个会话互不干扰
- TC-STORE-CHAT-004: 开场失败 → error 置位、无残留半截；retry 重发开场成功（结论 18）
- TC-STORE-CHAT-005: 回复中途断 → 保留半截 AI 文字 + error；retry 重发该轮、半截被替换不重复追加（结论 19）
- TC-STORE-CHAT-006: ask 追加 user 消息，请求体带对话历史（截断后）
- TC-STORE-QUIZ-001: QuizStore fetchSessions 载入场次列表
- TC-STORE-QUIZ-002: QuizStore createSession POST 题目 id 并返回场次
- TC-STORE-QUIZ-003: QuizStore deleteSession 调 DELETE 并从列表移除（GAP-1）
- TC-STORE-QUIZ-004: 删除失败 → 记错误、不抛出，列表不动（与 deleteResume/deleteSkill 一致）
- TC-STORE-QUIZ-005: startAssessment POST 技能 id，返回场次号，清掉旧 currentSession，不动全局 loading
- TC-STORE-QUIZ-006: startAssessment 失败 → error 置位并抛出（入口按钮显示局部错误）
- TC-STORE-MI-001: InterviewStore startInterview POST 请求并设为当前会话
- TC-STORE-MI-002: 开启失败 → 记错误并抛给调用方
- TC-STORE-MI-003: fetchSessions 按状态拼查询串；deleteInterview 从列表移除
- TC-STORE-MI-004: endInterview 返回综合评价并更新当前会话
- TC-STORE-MI-005: askQuestion 解析 SSE —— 评分、难度调整、回复拼接、末尾追加 AI 消息（用户消息带评分 metadata）
- TC-STORE-MI-006: 收到降级文案 → 转入错误态，不追加 AI 消息
- TC-STORE-MI-007: HTTP 失败 → 记错误，仅保留本地追加的用户消息

### TC-HL 系列（划词高亮）
- TC-HL-001: applyHighlights 基础匹配/多处高亮
- TC-HL-002: 最长优先匹配 + 重叠区间处理
- TC-HL-003: 边界（空文本/未命中/空白过滤/开头结尾）
- TC-HL-004: contentHighlightKey 缓存 key

### TC-CACHE 系列（AI 结果缓存走服务端，local_cache.test.ts；2026-10-18 从 localStorage 迁 `ai_cache`）
- TC-CACHE-001: `cacheGet` → `GET /api/ai/cache?key=`（URL 编码），`value: null` 原样返回；服务端不可达当没缓存、不抛
- TC-CACHE-002: `cacheSet` → `PUT /api/ai/cache {key, value}`，写失败静默；`cacheDel` → DELETE
- TC-CACHE-003: 结构化值 JSON 来回仍是原对象；坏 JSON 当没缓存
- TC-CACHE-004: 键固定（`explain__{skillId}__step{n}` / `topic__…__{topic}` / `cornell_prompts__…` / `explain_topics__…` / `jd_questions__{tech}__{level}`，LearningPanel 与 JD 两页共用，改名会丢缓存）
- TC-CACHE-005: `hasQuestions` —— 空题列表 / 缺字段 / null / undefined 都算「没拿到题」（`{questions: []}` 是 200 空结果；当已加载会让缓存分支永久命中，再点也不调 AI）

### TC-CHAT-PERSIST 系列（问一问 localStorage，chat_persist.test.ts）
- TC-CHAT-PERSIST-001: 按用户读回房间：`open` 不再请求 AI、不重跑开场（`chat_rooms__u{id}`）
- TC-CHAT-PERSIST-002: 别的用户的房间不串进来

### TC-API 系列
- TC-API-001: GET 请求处理
- TC-API-002: POST 请求处理
- TC-API-003: 错误响应处理（JSON detail；空错误体退回 `HTTP {status}`，不再抛 SyntaxError）
- TC-API-004: 业务端点 401 抛 `ApiError.status=401` 并派发 `auth:unauthorized` 事件；`/api/auth/*` 的 401（密码错）不派发

## 运行命令

```bash
# 后端
cd backend && source venv/Scripts/activate
python -m pytest tests/ -v

# 前端（frontend/ 目录）
npx vitest run
npx vitest          # watch 模式

# E2E（frontend/ 目录）
npm run test:e2e
```
