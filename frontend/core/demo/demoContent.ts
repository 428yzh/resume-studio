/**
 * 游客（未登录）看到的示例数据。
 *
 * 直接喂给真实页面的 store —— 页面结构一份，不另写一套「展示版」。
 * id 一律为负：真实数据来自数据库自增主键（正整数），负数永远不会撞上，
 * 登录后可以据此一次性清掉示例、换成真数据（见三个页面的 user effect）。
 */
import type { Resume } from "@core/models/resume";
import type { ResumeTemplate } from "@core/models/template";
import type { Skill } from "@core/models/skill";
import type { JDAnalysis, JDAnalysisListItem } from "@core/models/jd";
import type { TruthQuestion } from "@core/models/truth";
import type { FeynmanTopic, FeynmanTopicListItem } from "@core/models/feynman";

const SEEDED_AT = "2026-10-16T10:00:00.000Z";

export const DEMO_RESUME: Resume = {
  id: -1,
  title: "林晓 · 高级前端工程师",
  template_id: -1,
  target_company: "字节跳动",
  target_position: "高级前端工程师",
  created_at: SEEDED_AT,
  updated_at: SEEDED_AT,
  sections: {
    header: {
      name: "林晓",
      email: "linxiao@example.com",
      phone: "138-0000-0000",
      location: "上海",
      title: "高级前端工程师",
    },
    summary: {
      content:
        "5 年前端开发经验，专注 React 生态与工程化建设。主导过多个中后台系统从 0 到 1 的搭建，擅长性能优化与组件体系设计。",
    },
    experience: [
      {
        id: "demo-exp-1",
        company: "某互联网公司",
        position: "高级前端工程师",
        start_date: "2022-03",
        end_date: "",
        current: true,
        description:
          "负责核心业务中台前端架构：\n• 搭建组件库，覆盖 20+ 业务页面，开发效率提升约 40%\n• 首屏加载从 3.2s 优化到 1.1s（路由懒加载 + 资源拆分）\n• 推动 TypeScript 与单元测试落地，线上事故率下降 60%",
      },
      {
        id: "demo-exp-2",
        company: "某创业公司",
        position: "前端工程师",
        start_date: "2020-07",
        end_date: "2022-02",
        current: false,
        description: "从 0 搭建 SaaS 管理后台，独立完成权限、表单、图表等核心模块。",
      },
    ],
    education: [
      {
        id: "demo-edu-1",
        school: "华东理工大学",
        degree: "本科",
        major: "计算机科学与技术",
        start_date: "2016-09",
        end_date: "2020-06",
      },
    ],
    skills: {
      items: [
        { id: "demo-skill-1", name: "React", level: "expert" },
        { id: "demo-skill-2", name: "TypeScript", level: "advanced" },
        { id: "demo-skill-3", name: "Vite", level: "advanced" },
        { id: "demo-skill-4", name: "Node.js", level: "intermediate" },
      ],
      description: "",
    },
    projects: [
      {
        id: "demo-prj-1",
        name: "企业级组件库",
        role: "前端负责人",
        tech_stack: "React, TypeScript, Vite",
        url: "",
        description: "沉淀 30+ 通用组件与设计 token，支撑 8 条业务线复用。",
      },
    ],
  },
};

export const DEMO_TEMPLATES: ResumeTemplate[] = [
  {
    id: -1,
    name: "经典专业",
    description: "示例模板",
    structure: { sections: [], style: {} },
    is_default: true,
    created_at: SEEDED_AT,
  },
];

export const DEMO_SKILLS: Skill[] = [
  {
    id: -1,
    name: "React",
    category: "前端",
    proficiency: 82,
    source: "JD 分析",
    notes: "熟悉 Hooks、并发渲染与性能优化，做过组件库设计。",
    learned_at: null,
    created_at: SEEDED_AT,
    has_graph: true,
    graph_summary: {
      score: 78, tested: 6, mastered: 7, total: 8, total_all: 8, depth: 3, units: 4,
      lowest: { id: "3", title: "并发渲染", score: 42 },
    },
  },
  {
    id: -2,
    name: "TypeScript",
    category: "前端",
    proficiency: null,
    source: "手动添加",
    notes: "类型体操不熟，泛型推导经常要查文档。",
    learned_at: null,
    created_at: SEEDED_AT,
    has_graph: true,
    graph_summary: {
      score: null, tested: 2, mastered: 2, total: 5, total_all: 9, depth: 3, units: 4, lowest: null,
    },
  },
  {
    id: -3,
    name: "PostgreSQL",
    category: "数据库",
    proficiency: 55,
    source: "JD 分析",
    notes: "索引与执行计划了解皮毛，复杂查询优化是短板。",
    learned_at: null,
    created_at: SEEDED_AT,
    has_graph: true,
    graph_summary: {
      score: 34, tested: 5, mastered: 6, total: 7, total_all: 8, depth: 3, units: 3,
      lowest: { id: "2.1", title: "执行计划", score: 18 },
    },
  },
  {
    id: -4,
    name: "Docker",
    category: "运维",
    proficiency: null,
    source: "手动添加",
    notes: "会写 Dockerfile，compose 多服务编排没实践过。",
    learned_at: null,
    created_at: SEEDED_AT,
    has_graph: false,
    graph_summary: null,
  },
  {
    id: -5,
    name: "Redis",
    category: "数据库",
    proficiency: 67,
    source: "JD 分析",
    notes: "缓存与分布式锁常用，持久化策略理解不深。",
    learned_at: null,
    created_at: SEEDED_AT,
    has_graph: true,
    graph_summary: {
      score: 62, tested: 7, mastered: 8, total: 9, total_all: 9, depth: 2, units: 3,
      lowest: { id: "4", title: "持久化", score: 35 },
    },
  },
  {
    id: -6,
    name: "前端工程化",
    category: "前端",
    proficiency: null,
    source: "手动添加",
    notes: "Vite / Webpack 配置改过，构建性能分析没有系统做过。",
    learned_at: null,
    created_at: SEEDED_AT,
    has_graph: false,
    graph_summary: null,
  },
];

export const DEMO_JD: JDAnalysis = {
  id: -2,
  company: "字节跳动",
  position: "高级前端工程师",
  title: "字节跳动 · 高级前端工程师",
  jd_text:
    "职位描述：\n1. 负责核心业务前端架构设计与开发；\n2. 推动前端工程化与性能优化落地；\n3. 与产品、后端协作完成需求交付。\n\n任职要求：\n1. 5 年以上前端开发经验，精通 React 与 TypeScript；\n2. 熟悉 Node.js，了解 Redis 等常用中间件；\n3. 有中大型项目性能优化经验者优先。",
  tech_stack: [
    { name: "React", category: "前端", required_level: "精通", priority: 1 },
    { name: "TypeScript", category: "前端", required_level: "熟悉", priority: 2 },
    { name: "Node.js", category: "后端", required_level: "熟悉", priority: 3 },
    { name: "Webpack", category: "工程化", required_level: "熟悉", priority: 4 },
    { name: "Redis", category: "数据库", required_level: "了解", priority: 5 },
  ],
  analysis_result: {
    insights: [
      { title: "业务在做什么", content: "字节跳动的成熟期 ToC 内容平台，核心场景是内容消费与创作者工作台，前端直接面向海量用户。" },
      { title: "团队缺什么人", content: "以业务交付为主，同时补前端架构：既要接需求，也要推动工程化与性能优化落地。" },
      { title: "职级与经验要求", content: "5 年以上，要求独立负责核心模块；JD 没提带人，偏高级执行而不是管理岗。" },
      { title: "薪资范围暗示的定位", content: "JD 未写薪资，无法判断档位；按岗位深度看至少是高级工程师预算。" },
      { title: "岗位的真实产出", content: "交付可上线的业务功能与可量化的性能优化结果，产出是代码和方案，不背业务指标。" },
    ],
    key_requirements: [
      "5 年以上前端开发经验",
      "精通 React 生态与状态管理",
      "有性能优化与工程化落地经验",
      "良好的跨团队沟通能力",
    ],
    experience_years: "5-10 年",
    education: "本科及以上",
  },
  resume_id: DEMO_RESUME.id,
  created_at: SEEDED_AT,
};

export const DEMO_JD_ANALYSES: JDAnalysisListItem[] = [
  {
    id: DEMO_JD.id,
    company: DEMO_JD.company,
    position: DEMO_JD.position,
    title: DEMO_JD.title,
    resume_id: DEMO_RESUME.id,
    created_at: SEEDED_AT,
  },
  {
    id: -3,
    company: "阿里巴巴",
    position: "前端工程师",
    title: "阿里巴巴 · 前端工程师",
    resume_id: DEMO_RESUME.id,
    created_at: "2026-10-12T09:00:00.000Z",
  },
];

const demoQuestion = (
  id: number, question: string, answer_ai: string,
  difficulty: TruthQuestion["difficulty"], tech: string,
): TruthQuestion => ({
  id,
  question,
  source_question_id: `demo-${Math.abs(id)}`,
  answer_ai,
  tech_tags: [tech],
  round: "",
  favorite: false,
  familiar: false,
  difficulty,
  note: "",
  review_due: null,
  review_interval: 0,
  review_ease: 2.5,
  review_count: 0,
  last_reviewed_at: null,
  post_id: -1,
  source: "demo",
  question_url: "",
  post_title: "示例题库",
  post_url: "",
  posted_at: "",
  company: "",
});

/** 游客可读的示例题：只展示题目 / 标准答案，任何写操作弹登录。 */
export const DEMO_TRUTH_QUESTIONS: TruthQuestion[] = [
  demoQuestion(
    -101,
    "React 中 key 的作用是什么？为什么不要用数组下标？",
    "key 是 React 用来识别列表项身份的标记。Diff 时 React 按 key 判断“这一项还是不是原来那一项”，从而复用或移动 DOM。\n\n用数组下标当 key，在插入、删除、排序时下标会整体错位，React 会把原来的 DOM 复用到错误的数据上，导致输入框内容串位、动画错乱，甚至组件状态错乱。\n\n**讲解要点**\n- key 只在兄弟节点之间唯一，不需要全局唯一\n- 稳定业务 id 优先；没有 id 时才考虑其它稳定值\n- 下标只适合“纯静态、不增删排序”的列表",
    "easy", "React",
  ),
  demoQuestion(
    -102,
    "浏览器从输入 URL 到页面展示，中间发生了什么？",
    "依次经过：URL 解析与缓存检查 → DNS 解析 → TCP / TLS 握手 → 发送 HTTP 请求 → 服务端返回响应 → 浏览器解析 HTML 构建 DOM → 解析 CSS 构建 CSSOM → 合成渲染树 → 布局 → 绘制 → 合成。\n\n其中 JS 会阻塞 DOM 解析（除非 async / defer），CSS 会阻塞渲染。首屏性能优化通常从减少关键请求、压缩资源、预加载和缓存入手。\n\n**讲解要点**\n- DNS、TCP、TLS 是网络阶段\n- DOM / CSSOM → Render Tree → Layout → Paint\n- JS 与 CSS 都可能阻塞首屏",
    "easy", "浏览器",
  ),
  demoQuestion(
    -103,
    "useEffect 的依赖数组到底怎么决定执行时机？",
    "依赖数组里放的是 effect 读取的响应式值。React 在每次渲染后浅比较依赖：变了就清理旧 effect 再执行新的；没变就跳过。\n\n空数组表示“只在挂载后执行一次、卸载时清理”；不传数组表示每次渲染后都执行。依赖漏写会读到旧闭包，依赖多写会导致多余执行。\n\n**讲解要点**\n- 依赖是“这次渲染里用到的值”，不是“想让它在什么时候跑”\n- 清理函数在下次执行前和卸载时调用\n- 用 eslint-plugin-react-hooks 兜住漏依赖",
    "medium", "React",
  ),
  demoQuestion(
    -104,
    "为什么说 useEffect 里直接请求接口容易产生竞态？怎么解决？",
    "组件卸载或依赖快速变化时，旧请求可能比新请求更晚返回，把旧数据写进已经过期的组件状态，这就是竞态。\n\n常见解法：用 AbortController 在清理函数里取消请求；或者用一个 cancelled 标记，在 then 里判断是否已卸载；更完整的做法是把请求放进支持取消的请求库 / 状态层统一管理。\n\n**讲解要点**\n- 竞态来自“响应顺序”与“发起顺序”不一致\n- 清理函数里 abort 或置标记\n- 切换筛选条件时尤其容易复现",
    "medium", "React",
  ),
  demoQuestion(
    -105,
    "React 18 的并发渲染解决了什么问题？和防抖节流有什么区别？",
    "并发渲染让渲染过程可以被中断、恢复和丢弃，React 能把长任务拆开，优先处理用户输入这类高优更新，避免主线程被一次大渲染卡死。\n\n它解决的是“渲染任务的调度”，防抖节流解决的是“事件触发频率”。两者不在一个层面：防抖减少触发次数，并发渲染让已触发的渲染不阻塞交互。\n\n**讲解要点**\n- 并发渲染是调度能力，不等于多线程\n- startTransition 标记非紧急更新\n- 不能替代防抖节流，二者可叠加",
    "hard", "React",
  ),
  demoQuestion(
    -106,
    "前端如何设计一个可扩展的权限系统？",
    "先分层：路由级权限（能不能进页面）、菜单级权限（看不看得到入口）、按钮级权限（能不能操作）、数据级权限（能看哪些数据）。\n\n实现上把权限点收敛成一份声明式配置，登录后由后端下发权限码，前端用统一组件 / 指令判断；路由守卫和菜单生成都读同一份配置，避免三处各写一套。数据权限必须由后端兜底，前端隐藏只是体验，不是安全边界。\n\n**讲解要点**\n- 权限码集中管理，页面只引用不硬编码\n- 前端控制展示，后端控制真实访问\n- 预留角色 / 权限点扩展，不要写死角色名",
    "hard", "工程化",
  ),
];

// ── 费曼学习房间 ──
// 房间正文走真实渲染（讲解是正文、回应是旁注），示例只是一个已经聊到一半的房间。

const FE_AT = "2026-10-16T10:20:00.000Z";

export const DEMO_FEYNMAN_TOPICS: FeynmanTopicListItem[] = [
  {
    id: -101,
    skill_id: -1,
    name: "React",
    level: 1,
    status: "learning",
    breadth_left: 0,
    depth_left: 0,
    weak_points: ["并发渲染为什么卡", "依赖数组该写什么"],
    topic_ids: ["1"],
    has_problems: true,
    total_messages: 6,
    created_at: FE_AT,
    updated_at: FE_AT,
  },
  {
    id: -102,
    skill_id: -3,
    name: "PostgreSQL",
    level: 1,
    status: "completed",
    breadth_left: 0,
    depth_left: 0,
    weak_points: [],
    topic_ids: ["1"],
    has_problems: false,
    total_messages: 8,
    created_at: FE_AT,
    updated_at: FE_AT,
  },
];

export const DEMO_FEYNMAN_ROOM: FeynmanTopic = {
  id: -101,
  skill_id: -1,
  name: "React",
  level: 1,
  status: "learning",
  breadth_left: 0,
  depth_left: 0,
  learning_summary: null,
  weak_points: ["并发渲染为什么卡", "依赖数组该写什么"],
  knowledge_points: [
    { id: "1", title: "渲染机制", parent_id: null },
    { id: "1.1", title: "虚拟 DOM", parent_id: "1" },
    { id: "1.2", title: "协调与 diff", parent_id: "1" },
    { id: "1.3", title: "并发渲染", parent_id: "1" },
    { id: "2", title: "Hooks 规则", parent_id: null },
    { id: "2.1", title: "调用顺序", parent_id: "2" },
    { id: "2.2", title: "依赖数组", parent_id: "2" },
  ],
  covered_points: ["1.1", "1.2"],
  mentioned_points: ["1.3"],
  problems: [
    {
      id: -201,
      topic_id: -101,
      content: "并发渲染这一段只讲了“能被打断”，没说清长任务为什么会卡住输入。",
      source: "rubric",
      node_id: "1.3",
      dimension: "causality",
      status: "open",
      created_at: FE_AT,
      resolved_at: null,
    },
  ],
  question_queue: [
    {
      id: -401,
      question: "既然 diff 只在同层比较，把一棵子树跨层挪走会发生什么？",
      dimension: "causality",
      node_id: "1.2",
      status: "open",
      created_at: FE_AT,
    },
    {
      id: -402,
      question: "有没有哪种场景下，用数组下标当 key 其实不会出问题？",
      dimension: "boundary",
      node_id: "1.2",
      status: "open",
      created_at: FE_AT,
    },
  ],
  created_at: FE_AT,
  updated_at: FE_AT,
  messages: [
    {
      id: -301,
      role: "user",
      content:
        "虚拟 DOM 就是用一个 JS 对象描述真实 DOM 的结构。每次 setState 之后 React 会生成一棵新的树，然后把它和上一棵比较，算出最小的改动，只把这个改动应用到真实 DOM 上。所以好处是我不用手动操作 DOM，视图和状态能对上。",
      level: null,
      action: "socratic",
      created_at: FE_AT,
    },
    {
      id: -302,
      role: "ai",
      content:
        "你说清了两件事：树是 JS 对象、比较之后只改差异。\n\n不过「最小改动」这个词说得太满了 —— diff 给的是**近似最小**，不是最优解，这也是它只在同层比较、要靠 key 对齐同级节点的原因。\n\n往下走一层：协调（reconciliation）这一步，React 到底在比什么？",
      level: null,
      action: "socratic",
      created_at: FE_AT,
    },
    {
      id: -303,
      role: "user",
      content:
        "协调就是比较。React 从根节点开始，只在同一层之间比：类型不一样就把老的整棵子树扔掉重建，类型一样就更新属性。列表靠 key 判断哪个跟哪个是同一个，没有 key 就只能按顺序对，插到前面就全错位。",
      level: null,
      action: "socratic",
      created_at: FE_AT,
    },
    {
      id: -304,
      role: "ai",
      content:
        "这段讲得清楚，尤其是「类型不同就整棵重建」和「key 决定谁跟谁是同一个」这两条。\n\n有一个地方可以再往下推：既然 diff 只在同层比较，那把一棵子树跨层挪走会发生什么？别记结论，从「同层比较」这个前提出发推一下。",
      level: null,
      action: "socratic",
      created_at: FE_AT,
    },
    {
      id: -305,
      role: "user",
      content:
        "不同层就不比了，所以它看到的是原来的位置没了、新位置多了，就会删掉再重建。所以跨层移动性能很差，哪怕看起来只是挪了一下。",
      level: null,
      action: "socratic",
      created_at: FE_AT,
    },
    {
      id: -306,
      role: "ai",
      content:
        "对，这就是同层比较的直接代价，而且你是从前提出发推出来的，不是背的。\n\n最后一个问题：为什么团队会把「别拿数组下标当 key」说成一条规则？什么情况下用下标真的会出问题，什么情况下其实无所谓？",
      level: null,
      action: "socratic",
      created_at: FE_AT,
    },
  ],
  evidence: [
    {
      id: -401,
      message_id: -301,
      node_id: "1",
      dimension: "simplification",
      score: 0.9,
      evidence: ["虚拟 DOM 就是用一个 JS 对象描述真实 DOM 的结构"],
      judge_reason: "用对象描述结构，没有堆术语",
      missing: [],
      follow_up: [],
      confidence: "high",
      created_at: FE_AT,
    },
    {
      id: -402,
      message_id: -303,
      node_id: "1",
      dimension: "causality",
      score: 0.9,
      evidence: ["类型不一样就把老的整棵子树扔掉重建"],
      judge_reason: "从前提到结果讲清了重建的条件",
      missing: [],
      follow_up: [],
      confidence: "high",
      created_at: FE_AT,
    },
    {
      id: -403,
      message_id: -305,
      node_id: "1",
      dimension: "transfer",
      score: 0.6,
      evidence: ["跨层移动性能很差，哪怕看起来只是挪了一下"],
      judge_reason: "举了跨层移动这个例子，但没延伸到自己项目里的场景",
      missing: ["缺一个真实场景的例子"],
      follow_up: ["你项目里有没有跨层挪动节点的场景？"],
      confidence: "medium",
      created_at: FE_AT,
    },
  ],
  rubric_state: {
    dimensions: {
      accuracy: { stable: 0.9, latest: 0.9, count: 3, effective: 0.9 },
      simplification: { stable: 0.9, latest: 0.9, count: 2, effective: 0.9 },
      causality: { stable: 0.6, latest: 0.6, count: 2, effective: 0.6 },
      boundary: { stable: null, latest: null, count: 0, effective: null },
      transfer: { stable: 0.6, latest: 0.6, count: 1, effective: 0.6 },
    },
    ready: false,
  },
};
