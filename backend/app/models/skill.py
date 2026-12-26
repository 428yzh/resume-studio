from sqlalchemy import Column, Integer, String, Text, Boolean, DateTime, ForeignKey, func
from app.database.connection import Base


class Skill(Base):
    __tablename__ = "skills"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(Integer, nullable=True, index=True)
    name = Column(String(100), nullable=False)
    category = Column(String(100), default="")  # 前端/后端/数据库/工具/其他
    # 0-100 自评；NULL = 用户尚未表态（「未验证」），不要用 0 冒充
    proficiency = Column(Integer, nullable=True)
    source = Column(String(200), default="")  # 来源：JD分析/手动添加
    notes = Column(Text, default="")
    learned_at = Column(DateTime, nullable=True)
    learning_plan = Column(Text, default="")  # JSON：AI 学习计划
    # JSON：AI 生成的知识图谱（严格树）。NULL = 还没生成 —— 卡片据此显示「未生成图谱」，
    # 所以它必须能和「生成了一张空图」区分开，不能用 "" 当默认值
    knowledge_graph = Column(Text, nullable=True)
    # JSON 数组：手动勾选「已完成」的单元 unit_key（节点 id 逗号连接 / 老计划 "step{n}"）。
    # 用 unit_key 不用步骤号：重新切分学习计划后步骤号会指向别的内容（同 skill_notes.unit_key）
    completed_units = Column(Text, nullable=True)
    # JSON：{第三层子点 id: 0|1|2} —— 0 没接触 / 1 听过 / 2 能讲清。
    # 初测自评写入；费曼讲到子点时直接覆盖（覆盖=2、只提及=1）。不参与掌握分。
    self_assessment = Column(Text, nullable=True)
    # 加技能后的被动面试题同步是否跑过；NULL = 下次启动补跑
    questions_synced_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, server_default=func.now())
    updated_at = Column(DateTime, server_default=func.now(), onupdate=func.now())

    @property
    def has_graph(self) -> bool:
        """卡片靠它显示「已生成图谱」，不必为了一个布尔拉整棵树（20-30 节点 × N 个技能）"""
        return bool(self.knowledge_graph)

    @property
    def has_plan(self) -> bool:
        """已进入学习（有学习计划或勾过完成单元）—— 「最近更新」不只看生成图谱的，也含学过的"""
        return bool(self.learning_plan) or bool(self.completed_units)

    @property
    def questions_synced(self) -> bool:
        """卡片靠它决定显不显示「加载面试题」；NULL = 还没跑过或额度没用完"""
        return self.questions_synced_at is not None


class LearningResource(Base):
    __tablename__ = "learning_resources"

    id = Column(Integer, primary_key=True, autoincrement=True)
    skill_id = Column(Integer, ForeignKey("skills.id", ondelete="CASCADE"), nullable=False)
    title = Column(String(200), nullable=False)
    url = Column(String(500), default="")
    type = Column(String(50), default="article")  # article/video/course/book
    completed = Column(Boolean, default=False)


class SkillNote(Base):
    """学习笔记（Cornell 笔记原文）。搬服务端是为了让 AI 能复盘（⑤）——
    笔记留在浏览器里，服务端拿不到原文，复盘就无从谈起。"""

    __tablename__ = "skill_notes"

    id = Column(Integer, primary_key=True, autoincrement=True)
    skill_id = Column(Integer, ForeignKey("skills.id", ondelete="CASCADE"), nullable=False)
    # 这条笔记属于图谱的哪一块：node_ids 逗号连接（了解档一个单元合并多个顶层节点 → "4,5"）。
    # 不用学习计划的步骤号：重新切分计划（换 required_level）会让旧步骤号指向别的内容，
    # 笔记就静默错位了（待决策 D9）。图谱生成一次后不再重生成（A5），节点 id 才是稳定锚。
    # 老计划没有 node_ids，用 "step{n}" 兜底 —— 反正那时也没别的可指。
    unit_key = Column(String(100), nullable=False)
    # JSON {cues, notes, summary}。存 Text 不存 JSON 列：跟本表其余 JSON 字段一致，
    # 且笔记只整体读写，不按字段查询
    cornell = Column(Text, default="")
    # 漂浮便签（随手记）原文。跟 Cornell 共用 (skill_id, unit_key)，但不参与计分
    sticky = Column(Text, default="")
    updated_at = Column(DateTime, server_default=func.now(), onupdate=func.now())


class SkillAnnotation(Base):
    """标注式提问：一个单元一棵便签树，整块 JSON 存取。
    形状 = [{id, parentId, anchor, title, messages, createdAt}]，扁平数组用 parentId 组树。
    只整体读写，不按字段查询 —— 与 SkillNote 同一套 (skill_id, unit_key) 归属。"""

    __tablename__ = "skill_annotations"

    id = Column(Integer, primary_key=True, autoincrement=True)
    skill_id = Column(Integer, ForeignKey("skills.id", ondelete="CASCADE"), nullable=False)
    unit_key = Column(String(100), nullable=False)
    items = Column(Text, default="[]")
    updated_at = Column(DateTime, server_default=func.now(), onupdate=func.now())


class InterviewQuestion(Base):
    __tablename__ = "interview_questions"

    id = Column(Integer, primary_key=True, autoincrement=True)
    skill_id = Column(Integer, ForeignKey("skills.id", ondelete="CASCADE"), nullable=False)
    question = Column(Text, nullable=False)
    answer = Column(Text, default="")
    difficulty = Column(String(20), default="medium")  # easy/medium/hard
