from sqlalchemy import Boolean, Column, Float, Integer, String, Text, DateTime, ForeignKey, UniqueConstraint, func
from app.database.connection import Base


class InterviewPost(Base):
    """牛客面经原文。题库以它为源，问题都挂在它下面。"""

    __tablename__ = "interview_posts"

    id = Column(Integer, primary_key=True, autoincrement=True)
    user_id = Column(Integer, nullable=True, index=True)
    company = Column(String(50), default="")  # 抓取时选的公司；不选 = 空
    source = Column(String(30), default="mianshiya", index=True)  # mianshiya / github / nowcoder
    title = Column(String(300), nullable=False)
    url = Column(String(500), nullable=False)  # 归一化后的原帖链接（去 query）
    author = Column(String(100), default="")
    posted_at = Column(String(30), default="")  # 原文时间原样存（"10-19 21:31"），解析不出就空
    content = Column(Text, default="")  # 面经正文 markdown
    created_at = Column(DateTime, server_default=func.now())

    # 同一个人的题库里同一篇面经只进一次；重抓靠它兜底
    __table_args__ = (UniqueConstraint("user_id", "url", name="uq_interview_posts_user_url"),)


class TruthQuestion(Base):
    """从面经里抽出来的真题。答主写了回答就存原文，没写才由 AI 补。"""

    __tablename__ = "truth_questions"

    id = Column(Integer, primary_key=True, autoincrement=True)
    post_id = Column(
        Integer, ForeignKey("interview_posts.id", ondelete="CASCADE"), nullable=False, index=True
    )
    question = Column(Text, nullable=False)
    # 面试鸭 / 牛客的题目 id，跨题库去重用。牛客是复合 id（`nowcoder:<long>:<hash>`），
    # 40 位会截断，放宽到 128
    source_question_id = Column(String(128), nullable=True, index=True)
    answer_original = Column(Text, default="")  # 旧数据保留；新流程不再抓节选
    answer_ai = Column(Text, default="")  # AI 讲解（生成一次后就是缓存）
    tech_tags = Column(Text, default="[]")  # JSON 数组，代码按关键词判定
    difficulty = Column(String(10), default="medium", index=True)  # easy / medium / hard
    round = Column(String(20), default="")  # 一面 / 二面 / 笔试 …（从标题提取）
    sort_order = Column(Integer, default=0)  # 面经里的原始顺序
    favorite = Column(Boolean, default=False, index=True)  # 收藏夹
    familiar = Column(Boolean, default=False, index=True)  # 已熟悉（背单词式标记）
    note = Column(Text, default="")  # 用户自己的理解 / 口诀 / 追问
    review_due = Column(DateTime, nullable=True, index=True)  # 下次复习时间
    review_interval = Column(Integer, default=0)  # 当前间隔（天）
    review_ease = Column(Float, default=2.5)  # Anki ease
    review_count = Column(Integer, default=0)
    last_reviewed_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, server_default=func.now())
