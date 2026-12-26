from pydantic import BaseModel
from datetime import datetime
from typing import Optional


class SkillCreate(BaseModel):
    name: str
    category: str = ""
    # 不预填 0：「没表态」和「自评 0 分」是两件事
    proficiency: Optional[int] = None
    source: str = ""
    notes: str = ""


class SkillBulkItem(BaseModel):
    """JD 技术栈批量导入的一条。只收 name/category/source ——
    批量场景不会有自评/备注，别让 payload 顺手把 proficiency 塞进来。"""
    name: str
    category: str = ""
    source: str = ""


class SkillBulkRequest(BaseModel):
    items: list[SkillBulkItem]


class SkillBulkResponse(BaseModel):
    created: list[str]
    skipped: list[str]


class SkillUpdate(BaseModel):
    name: Optional[str] = None
    category: Optional[str] = None
    proficiency: Optional[int] = None
    notes: Optional[str] = None
    source: Optional[str] = None


class GraphLowest(BaseModel):
    """最低的那个顶层块（分数地图的最高优先级线索：哪块虚）"""
    id: str
    title: str
    score: int
    source: Optional[str] = None


class NextUnit(BaseModel):
    """当前该学哪个单元（技能库首页的「继续学习」入口）"""
    step: int
    title: str


class GraphSummary(BaseModel):
    """卡片正面三件套（设计 4.1）：覆盖率 × 状态 × 单元数。列表接口现算，不落库。

    2026-11-12 起分母按**已自测**算（没自测的不算掌握也不算没掌握）：
      total   = 已自测的子点数（0 = 还没自测）
      total_all = 图谱里全部子点数（页头「共 N 个知识点」用）
      tested  = 其中**费曼已验证**的（只认客观覆盖证据）
      mastered = 其中**已掌握**的（费曼覆盖 或 自评「能讲清」）
    """
    score: Optional[int] = None
    # 分数来源：现在只剩 feynman（掌握度）；mixed 是历史多来源混合的老数据
    source: Optional[str] = None
    evidence_count: int = 0
    tested: int = 0
    mastered: int = 0
    total: int = 0
    total_all: int = 0
    depth: int = 0
    units: int = 0
    next_unit: Optional[NextUnit] = None
    # 已学完（子点都接触过 / 勾过完成）的单元 step
    done_units: list[int] = []
    lowest: Optional[GraphLowest] = None


class SkillResponse(BaseModel):
    id: int
    name: str
    category: str
    proficiency: Optional[int] = None
    source: str
    notes: str
    learned_at: Optional[datetime] = None
    created_at: datetime
    updated_at: Optional[datetime] = None
    # 是否已生成知识图谱。只给布尔不给树：列表页要的是「生成过没有」，
    # 整棵树等展开时再单独 GET /graph
    has_graph: bool = False
    # 是否已进入学习（有学习计划 / 勾过完成单元）；没生成图谱也可能为 true
    has_plan: bool = False
    # 面试题是否已后台加载过；false = 卡片上显示「加载面试题」
    questions_synced: bool = False
    # 卡片正面的图谱摘要；没图谱 → None（展开工作台时仍走 GET /graph 拿整棵树）
    graph_summary: Optional[GraphSummary] = None

    model_config = {"from_attributes": True}


class LearningResourceResponse(BaseModel):
    id: int
    skill_id: int
    title: str
    url: str
    type: str
    completed: bool

    model_config = {"from_attributes": True}


class LearningResourceCreate(BaseModel):
    title: str
    url: str = ""
    type: str = "article"
    completed: bool = False


class LearningResourceUpdate(BaseModel):
    title: str | None = None
    url: str | None = None
    type: str | None = None
    completed: bool | None = None


class SkillNoteUpsert(BaseModel):
    """unit_key：这条笔记挂在哪一块图谱上（node_ids 逗号连接 / 老计划 "step{n}"）"""
    unit_key: str
    # JSON {cues, notes, summary}，原样存原样取 —— 服务端只有在复盘时才拆开读 notes 字段。
    # None = 这次只改便签，别把 Cornell 覆盖成空
    cornell: Optional[str] = None
    # 漂浮便签原文；None 同理（只改 Cornell 时保留便签）
    sticky: Optional[str] = None


class SkillNoteResponse(BaseModel):
    unit_key: str
    cornell: str
    sticky: str = ""
    updated_at: Optional[datetime] = None

    model_config = {"from_attributes": True}


class UnitProgressUpdate(BaseModel):
    unit_key: str
    completed: bool


class UnitProgressResponse(BaseModel):
    completed_units: list[str] = []


class NoteChatMessage(BaseModel):
    role: str  # "user" / "ai"
    content: str = ""


class NoteChatRequest(BaseModel):
    """messages: [] = 开场（打开会话时先让 AI 读一遍这块笔记）"""
    unit_key: str
    messages: list[NoteChatMessage] = []
    # 划词便签：选中的原文（回答聚焦这一段，不扩散）
    focus_text: str = ""
    # 父便签链（每条 "问：… / 答：…"），让子便签的回答接得上一路问下来
    ancestors: list[str] = []


class NoteTopicRequest(BaseModel):
    """把一条提问收敛成 ≤12 字主题，做右侧书签标签"""
    question: str
    # 划词便签：选中的原文，和问题一起决定主题（自由提问为空）
    focus_text: str = ""


class SkillAnnotationsUpsert(BaseModel):
    """一个单元整棵便签树，前端原样存、原样取（不做字段级校验）"""
    unit_key: str
    items: list[dict] = []


class InterviewQuestionResponse(BaseModel):
    id: int
    skill_id: int
    question: str
    answer: str
    difficulty: str

    model_config = {"from_attributes": True}


class InterviewQuestionCreate(BaseModel):
    question: str
    answer: str = ""
    difficulty: str = "medium"


class InterviewQuestionUpdate(BaseModel):
    question: str | None = None
    answer: str | None = None
    difficulty: str | None = None
