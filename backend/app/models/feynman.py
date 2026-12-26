from sqlalchemy import Column, Float, Integer, String, Text, DateTime, ForeignKey, func
from app.database.connection import Base


class FeynmanTopic(Base):
    """费曼教学房间（每个技能/主题一个房间）"""

    __tablename__ = "feynman_topics"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(Integer, nullable=True, index=True)
    skill_id = Column(Integer, ForeignKey("skills.id"), nullable=True)  # 关联技能库（可空，允许自由主题）
    name = Column(String(200), nullable=False)  # 主题名
    level = Column(Integer, default=1)  # 当前理解等级 1-5（单调上升）
    status = Column(String(20), default="learning")  # learning / completed
    breadth_left = Column(Integer, default=2)  # L3 广度追问预算
    depth_left = Column(Integer, default=2)  # L5 深度追问预算
    learning_summary = Column(Text, nullable=True)  # JSON：学习摘要（PPT 内容）
    weak_points = Column(Text, nullable=True)  # JSON：薄弱点列表（错误/答不上来累计，进 PPT）
    knowledge_points = Column(Text, nullable=True)  # JSON：[{id,title,parent_id}] 选中的第二层主题 + 它们的直接子点
    covered_points = Column(Text, nullable=True)  # JSON：["1.1","1.2"] 累计讲清的第三层子点 id（计入覆盖率）
    mentioned_points = Column(Text, nullable=True)  # JSON：["1.3"] 只提到、没讲清的子点（只作提示，不计覆盖率）
    pending_terms = Column(Text, nullable=True)  # JSON：[{term,node_id,asked}] 待解压术语队列（FIFO，每轮只问队首）
    created_at = Column(DateTime, server_default=func.now())
    updated_at = Column(DateTime, server_default=func.now(), onupdate=func.now())


class FeynmanMessage(Base):
    """费曼教学对话消息"""

    __tablename__ = "feynman_messages"

    id = Column(Integer, primary_key=True, autoincrement=True)
    topic_id = Column(Integer, ForeignKey("feynman_topics.id", ondelete="CASCADE"), nullable=False)
    role = Column(String(10), nullable=False)  # user / ai
    content = Column(Text, nullable=False)
    level = Column(Integer, nullable=True)  # AI 消息带理解等级徽章
    action = Column(String(30), default="")  # AI 动作：clarify_term / ask_example / breadth_question / restatement / depth_question / done
    created_at = Column(DateTime, server_default=func.now())


class FeynmanRubricEvidence(Base):
    """单轮五维证据（Rubric v2.0）：一行 = 一轮 × 一维。

    这里存的是**证据**，不是节点掌握度：主题分在读取图谱时由
    services/rubric.py 现算（五维稳定值 + 第三层覆盖率），不落库。
    """

    __tablename__ = "feynman_rubric_evidence"

    id = Column(Integer, primary_key=True, autoincrement=True)
    topic_id = Column(Integer, ForeignKey("feynman_topics.id", ondelete="CASCADE"), nullable=False, index=True)
    message_id = Column(Integer, ForeignKey("feynman_messages.id", ondelete="CASCADE"), nullable=True, index=True)
    node_id = Column(String(20), nullable=True, index=True)  # 第二层主题 id（只有主题出分）
    dimension = Column(String(30), nullable=False)  # accuracy / simplification / causality / boundary / transfer
    score = Column(Float, nullable=False)  # 0 / 0.3 / 0.6 / 0.9
    evidence = Column(Text, nullable=False)  # JSON 数组：用户原话（至少一句）
    judge_reason = Column(Text, default="")  # 为什么给这一档
    missing = Column(Text, default="[]")  # JSON 数组：这一维缺什么
    follow_up = Column(Text, default="[]")  # JSON 数组：建议追问
    confidence = Column(String(10), default="medium")  # high / medium / low
    rubric_version = Column(String(30), default="rubric_v2.0")
    created_at = Column(DateTime, server_default=func.now())


class FeynmanProblem(Base):
    """费曼教学房间·问题跟踪（用户手动记录的教学缺陷/卡点）"""

    __tablename__ = "feynman_problems"

    id = Column(Integer, primary_key=True, autoincrement=True)
    topic_id = Column(Integer, ForeignKey("feynman_topics.id", ondelete="CASCADE"), nullable=False)
    content = Column(Text, nullable=False)  # 问题/卡点描述
    source = Column(String(20), default="manual")  # manual / rubric（准确性降级自动记）
    node_id = Column(String(20), nullable=True, index=True)  # 对应图谱主题/子点，去学用
    dimension = Column(String(30), default="")  # accuracy / simplification / ...
    status = Column(String(10), default="open")  # open / resolved
    created_at = Column(DateTime, server_default=func.now())
    resolved_at = Column(DateTime, nullable=True)


class FeynmanQuestion(Base):
    """费曼房间·问题队列：把诊断器产出的候选追问显式列出来，用户可忽略/标记已解决。

    房间不再靠一句接一句追问用户；候选问题全部进这里，由用户自己决定何时回答。
    """

    __tablename__ = "feynman_questions"

    id = Column(Integer, primary_key=True, autoincrement=True)
    topic_id = Column(Integer, ForeignKey("feynman_topics.id", ondelete="CASCADE"), nullable=False, index=True)
    question = Column(Text, nullable=False)
    dimension = Column(String(30), default="")  # accuracy / simplification / causality / boundary / transfer
    node_id = Column(String(20), nullable=True, index=True)
    status = Column(String(10), default="open", index=True)  # open / resolved（忽略直接删除）
    created_at = Column(DateTime, server_default=func.now())
    updated_at = Column(DateTime, server_default=func.now(), onupdate=func.now())
