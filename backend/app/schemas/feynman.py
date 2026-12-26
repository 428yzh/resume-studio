from pydantic import BaseModel
from datetime import datetime
from typing import Optional


class CreateTopicRequest(BaseModel):
    skill_id: Optional[int] = None  # 房间必须挂在技能图谱上
    node_ids: list[str] = []  # 选中的第二层主题；至少一个
    name: Optional[str] = None  # 不传就按选中的主题名拼


class MessageRequest(BaseModel):
    content: str
    node_id: Optional[str] = None  # 本轮讲的主题（第二层节点），必填，缺了 400


class CreateProblemRequest(BaseModel):
    content: str
    node_id: Optional[str] = None  # 对应图谱主题/子点；去学用


class UpdateProblemRequest(BaseModel):
    status: str  # open / resolved


class FeynmanProblemResponse(BaseModel):
    id: int
    topic_id: int
    content: str
    source: str = "manual"
    node_id: Optional[str] = None
    dimension: str = ""
    status: str = "open"
    created_at: datetime
    resolved_at: Optional[datetime] = None

    model_config = {"from_attributes": True}


class FeynmanPoint(BaseModel):
    id: str
    title: str
    parent_id: Optional[str] = None  # 空 = 可讲的第二层主题；有值 = 该主题的覆盖清单点


class FeynmanMessageResponse(BaseModel):
    id: int
    role: str  # user / ai
    content: str
    level: Optional[int] = None  # AI 消息的理解等级徽章
    action: str = ""
    created_at: datetime

    model_config = {"from_attributes": True}


class RubricEvidenceResponse(BaseModel):
    id: int
    message_id: Optional[int] = None
    node_id: Optional[str] = None
    dimension: str
    score: float
    evidence: list[str] = []
    judge_reason: str = ""
    missing: list[str] = []
    follow_up: list[str] = []
    confidence: str = "medium"
    created_at: datetime


class RubricDimensionState(BaseModel):
    stable: Optional[float] = None
    latest: Optional[float] = None
    count: int = 0
    effective: Optional[float] = None  # 劣化指标缺失时按 0.9 计的出分用值


class RubricState(BaseModel):
    dimensions: dict[str, RubricDimensionState] = {}
    ready: bool = False


class QuestionStatusRequest(BaseModel):
    status: str  # open / resolved（忽略走 DELETE，不落状态）


class FeynmanQuestionResponse(BaseModel):
    id: int
    question: str
    dimension: str = ""
    node_id: Optional[str] = None
    status: str = "open"
    created_at: datetime

    model_config = {"from_attributes": True}


class FeynmanTopicResponse(BaseModel):
    id: int
    skill_id: Optional[int] = None
    name: str
    level: int = 1  # 旧字段：新房间不再更新，保留给老数据/兼容
    status: str = "learning"
    breadth_left: int = 2  # 旧字段
    depth_left: int = 2  # 旧字段
    learning_summary: Optional[dict] = None
    weak_points: list[str] = []
    knowledge_points: list[FeynmanPoint] = []  # 点单：选中的第二层主题 + 它们的直接子点
    covered_points: list[str] = []  # 累计讲清的第三层子点 id（计入覆盖率）
    mentioned_points: list[str] = []  # 只提到、没讲清的子点（只作提示）
    pending_terms: list[dict] = []  # 待解压术语队列：[{term, node_id, asked}]（FIFO，每轮只问队首）
    question_queue: list[FeynmanQuestionResponse] = []  # 候选追问队列：用户可忽略/标记已解决
    rubric_state: RubricState = RubricState()
    evidence: list[RubricEvidenceResponse] = []
    problems: list[FeynmanProblemResponse] = []
    created_at: datetime
    updated_at: datetime
    messages: list[FeynmanMessageResponse] = []

    model_config = {"from_attributes": True}


class FeynmanTopicListItem(BaseModel):
    id: int
    skill_id: Optional[int] = None
    name: str
    level: int = 1
    status: str = "learning"
    breadth_left: int = 2
    depth_left: int = 2
    weak_points: list[str] = []
    # 这个房间覆盖的第二层主题 id（前端用来判断「这个单元是否已有房间」）
    topic_ids: list[str] = []
    has_problems: bool = False  # 存在未解决问题（列表页 presence 标记，不显示数量）
    total_messages: int = 0
    created_at: datetime
    updated_at: datetime

    model_config = {"from_attributes": True}
