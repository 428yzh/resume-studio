/**
 * 首访引导（一次性聚光灯导览）的纯逻辑 —— 每个导览的步骤定义 + 「看过」标记（按导览 id 隔离）。
 * 锚点走 data-tour 属性（见 Layout / ResumeList / JDAnalysis），不绑文案、不绑 DOM 结构：改界面文字不会让导览指错。
 * 展示与 driver.js 装配在 web/components/AppTour.tsx，这里不碰 DOM。
 */
export interface TourStepDef {
  anchor: string | null; // data-tour 属性名；null = 无锚点，居中弹（欢迎步）
  title: string;
  body: string;
  side: "top" | "bottom";
  align: "start" | "center" | "end";
}

/** 导览清单：加一份导览 = 加一个条目，页面挂 <AppTour tourId="新id" /> 即可 */
export const TOURS = {
  /** 认路（三个板块）在前，最后一步落在「真正要点的那个按钮」上收尾；每步只说一件事。 */
  welcome: [
    {
      anchor: null,
      title: "欢迎使用职树",
      body: "带 AI 的求职工作台：写简历 → 分析 JD → 学技能 → 刷题和费曼练习，这条线走完就算上手了。30 秒带你认一下界面。",
      side: "bottom",
      align: "center",
    },
    {
      anchor: "nav-jd",
      title: "JD 分析",
      body: "拿到想投的岗位，把职位描述粘进来：AI 拆出技术栈，自动导入技能库。",
      side: "bottom",
      align: "start",
    },
    {
      anchor: "nav-skills",
      title: "技能库",
      body: "每个技能生成知识图谱和分块学习计划；边学边写笔记，学完直接出题检验。",
      side: "bottom",
      align: "start",
    },
    {
      anchor: "nav-quiz",
      title: "面试题库",
      body: "面试鸭真题配 AI 标准答案和讲解要点，默认遮住答案先回忆；支持收藏、标记已熟悉和记忆卡自评复习。",
      side: "bottom",
      align: "center",
    },
    {
      anchor: "create-resume",
      title: "从这里开始",
      body: "新建一份简历，或者直接导入现成的 PDF，AI 帮你整理好。",
      side: "bottom",
      align: "end",
    },
  ],

  /** 用户这次分析出结果后弹一份：教「这份结果能拿它干嘛」（由 JDAnalysis 的 justAnalyzed 开关驱动） */
  "jd-result": [
    {
      anchor: "jd-import",
      title: "批量导入技能库",
      body: "勾选这份 JD 要练的技术，点「导入选中」一次全加进技能库 —— 已经在库里的会自动跳过。",
      side: "bottom",
      align: "end",
    },
    {
      anchor: "jd-tech-list",
      title: "点技术名出面试题",
      body: "点任一技术名，按这个岗位要求的等级生成由易到难的面试题（展开看答案要点）；结果有缓存，再点不重调 AI。",
      side: "bottom",
      align: "start",
    },
    {
      anchor: "jd-history",
      title: "分析历史",
      body: "每次分析都留档：点一条就切回它的技术栈和解读，随时改名、删掉不要的。",
      side: "bottom",
      align: "start",
    },
  ],

  /** 第一次进费曼房间：讲什么、绿点是什么、怎么发第一段讲解 */
  "feynman-room": [
    {
      anchor: "feynman-graph",
      title: "先选一个主题",
      body: "图谱里第二层就是能讲的主题，点一个就开讲。第三层是它的子点，只用来标覆盖。",
      side: "bottom",
      align: "start",
    },
    {
      anchor: "feynman-coverage",
      title: "绿点 = 讲到了",
      body: "第三层子点讲到就变绿，没讲到是空心虚线。覆盖率会算进这个主题的最终得分 —— 讲全比讲深更重要。",
      side: "bottom",
      align: "start",
    },
    {
      anchor: "feynman-input",
      title: "用自己的话讲一遍",
      body: "房间按五维诊断（准确性 / 无术语简化 / 因果结构 / 边界与反例 / 迁移举例），再追问最该补的那一点。",
      side: "top",
      align: "center",
    },
  ],
} satisfies Record<string, TourStepDef[]>;

export type TourId = keyof typeof TOURS;

/** 「看过」标记按导览 id + 用户隔离：换账号登录不该继承别人看过的导览 */
export const tourSeenKey = (id: TourId, userId: number) =>
  `onboarding__tour__${id}__u${userId}`;

/** 账号系统上线前的未隔离标记（按 id 的旧键 + 更早的单键），只读一次、认领后删除 */
const legacyTourKey = (id: TourId) => `onboarding__tour__${id}`;
export const LEGACY_TOUR_SEEN_KEY = "onboarding__tour_seen";

export function tourSeen(id: TourId, userId: number): boolean {
  try {
    const key = tourSeenKey(id, userId);
    if (localStorage.getItem(key) === "1") return true;

    // 旧标记是账号系统前的单用户数据，归当前（首个）用户：认领一次后清掉旧键
    const legacy =
      localStorage.getItem(legacyTourKey(id)) === "1" ||
      (id === "welcome" && localStorage.getItem(LEGACY_TOUR_SEEN_KEY) === "1");
    if (legacy) {
      localStorage.setItem(key, "1");
      localStorage.removeItem(legacyTourKey(id));
      localStorage.removeItem(LEGACY_TOUR_SEEN_KEY);
      return true;
    }
    return false;
  } catch {
    return true; // 存不了的浏览器（禁 localStorage）就当看过，别每次刷新都弹
  }
}

export function markTourSeen(id: TourId, userId: number): void {
  try {
    localStorage.setItem(tourSeenKey(id, userId), "1");
  } catch {
    // 存不了就算了：最多下次再弹一遍，无伤大雅
  }
}
