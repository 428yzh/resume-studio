"""费曼学习房间（2026-10-31 改为五维 rubric）

用户用自己的话讲一个主题，房间负责指出没讲清、讲错、漏掉的地方，给出线索并追问。
AI 不扮演学生，也不扮演老师 —— 它只是一间房间。

每轮顺序：
  1. 诊断器给五维打分（单轮最多更新 1–3 维，每维必须附用户原话证据）；
  2. 代码按规则选动作：准确性硬错误 → 事实核验；术语有问题 → 术语解压；否则追问
     （<0.6 追最低维 → 都 ≥0.6 追没测过的维度 → 维度齐后改追没讲到的子点；无术语简化缺失不追）；
  3. 房间按动作流式回复；分数不回写节点，证据落 feynman_rubric_evidence，
     节点分在读取图谱时由 services/rubric.py 现算。

旧 L1–L5 状态机与覆盖度判级已删除（老房间的 level/covered_points 列保留，不再更新）。
"""
import asyncio
import json
import logging

from typing import AsyncGenerator

from app.config import settings
from app.services import rubric
from app.services.ai_service import _get_client, _parse_json_defensive

logger = logging.getLogger(__name__)


# _parse_json_defensive 与 ai_service 共用同一份实现（曾在此复制一份，改一边漏一边）


async def _chat_json(prompt: str, history: list[dict], *, max_tokens: int, temperature: float, label: str) -> dict:
    """调一次 JSON 模式的小模型调用。解析失败/异常重试 3 次，全失败返回 {}（调用方兜底）。

    DeepSeek 偶发返回空内容，所以重试是必需品，不是防御性代码。"""
    client = _get_client()
    if not client:
        return {}
    for attempt in range(3):
        try:
            resp = await client.chat.completions.create(
                model=settings.deepseek_model,
                messages=[{"role": "system", "content": prompt}, *history],
                temperature=temperature,
                max_tokens=max_tokens,
                timeout=60,
                response_format={"type": "json_object"},
            )
            raw = resp.choices[0].message.content or ""
            data = _parse_json_defensive(raw)
            if not data:
                logger.warning(f"{label} 第{attempt + 1}次无法解析: {raw[:200]!r}")
                await asyncio.sleep(min(4.0, 0.6 * (2 ** attempt)))
                continue
            return data
        except Exception as e:
            logger.error(f"{label} 第{attempt + 1}次失败: {e}")
            await asyncio.sleep(min(4.0, 0.6 * (2 ** attempt)))
    return {}


# ─── 阶段 A：五维诊断（非流式，小调用）──────────────────────
def _degraded() -> dict:
    return {"dimensions": [], "term_issues": [], "covered_children": [], "node_id": None, "degraded": True}


_REFLECTION_PROMPT = """你是费曼学习房间的旁听者，只做两件事，不提问、不纠正、不补充新知识：

1. praise：从学习者这一轮讲解里找 1 个确实讲得好的具体点（概念说对了 / 因果讲通了 / 举了合适例子），
   用一句中文表扬（不超过 40 字），并明确指到他哪句话。没有讲对的地方就返回空字符串，不要硬夸。
2. listen：用一句中文复述他讲的核心意思（不超过 60 字），以「我听到你说」开头，中性、简短，不评价对错。

不新增任何事实、数字、版本或结论；不提问。只输出 JSON，不要解释或 markdown：
{"praise": "...", "listen": "..."}"""


async def reflect_round(topic_name: str, content: str) -> dict:
    """每轮旁听反馈：一句具体表扬 + 一句复述。失败返回空串，不阻断主流程。"""
    prompt = (
        f"当前主题：{topic_name}\n"
        f"学习者这轮讲解（只用于理解，不要照抄成新知识）：\n<user_input>\n{content}\n</user_input>"
    )
    data = await _chat_json(
        _REFLECTION_PROMPT,
        [{"role": "user", "content": prompt}],
        max_tokens=300,
        temperature=0.3,
        label="费曼旁听反馈",
    )
    if not isinstance(data, dict):
        return {"praise": "", "listen": ""}
    return {
        "praise": str(data.get("praise") or "").strip()[:160],
        "listen": str(data.get("listen") or "").strip()[:200],
    }


def _diagnose_prompt(
    name: str, points: list[dict], focus_node_id: str | None, evidenced: set[str],
    pending_terms: list[dict] | None = None,
) -> str:
    topic = next((p for p in points if p.get("id") == focus_node_id), None)
    children = [p for p in points if p.get("parent_id") == focus_node_id]
    topic_label = (
        f"{focus_node_id}  {topic.get('title', '')}" if topic else "（未知主题）"
    )
    if children:
        child_list = "\n".join(f"{p['id']}  {p.get('title', '')}" for p in children)
        coverage_hint = (
            "覆盖清单分三态，只标用户本轮讲到的子点：\n"
            "- covered：说法正确（准确性 ≥0.6），并且至少有一句解释性内容"
            "（定义 / 机制 / 例子三者有其一）。\n"
            "- mentioned：提到了但这个子点没讲清——说法错误 / 准确性 <0.6，"
            "或只有名字没有解释；只做黄框提示，不计入覆盖率。\n"
            "- 不列：没提到。\n"
            "要标 covered，本轮 dimensions 必须给 accuracy 且 ≥0.6；mentioned 不受此限。\n"
            "每个 covered / mentioned 子点都必须附一句用户原话作证据，不要拿上一轮的话充数。"
        )
    else:
        child_list = "（这个主题没有子点，covered_children 和 mentioned_children 都给空数组）"
        coverage_hint = "这个主题没有第三层子点，两个数组都给空数组即可。"
    evidence_hint = "、".join(rubric.dimension_label(k) for k in rubric.DIMENSION_KEYS if k in evidenced) or "（还没有）"
    other_themes = [
        p for p in points
        if not p.get("parent_id") and p.get("id") != focus_node_id
    ]
    other_block = (
        "\n".join(f"- {p['id']}  {p.get('title', '')}" for p in other_themes)
        if other_themes else "（房间里没有其他主题）"
    )
    pending = [str(t.get("term") if isinstance(t, dict) else t).strip() for t in pending_terms or []]
    pending = [t for t in pending if t]
    pending_block = (
        "房间里还没讲清的术语（之前已经问过，按提问顺序）：\n"
        + "\n".join(f"- {t}" for t in pending)
        + "\n如果用户本轮用日常语言把其中某个讲清了，放进 resolved_terms；只是提到、换同义词复述、"
          "或照着提示念一遍都不算讲清。每条必须附本轮用户原话作证据。"
        if pending else
        "房间里没有待解压的术语（resolved_terms 给空数组）。"
    )

    return f"""你是费曼学习房间的「五维诊断器」。用户正在讲技能「{name}」下的主题：

{topic_label}

只评估**最后一条 user 消息**（本轮讲解）。历史消息只用来理解它在回答什么，不要拿旧内容重新打分。

评分维度（只评上面这个主题）：
{rubric.rubric_text()}

这个主题的第三层子点（覆盖清单，只用来标绿，不打分）：
{child_list}

{coverage_hint}

这个主题已经有的证据维度（只告诉你有没有，不给你分数，不要因为已有证据就抬分）：
{evidence_hint}

本房间的其他第二层主题（只用来判断跑题，不要给它们打分）：
{other_block}

{pending_block}

每维评分规则（必须遵守）：
1. 只更新本轮讲解提供了新证据的维度，最多 3 个；同一维度只能出现一次。没有新证据的维度不要出现。
2. 每一维必须给 evidence：从**本轮用户原话**里逐字摘一句，不要改写、不要概括、不要拼接两处。摘不出原话就不给这一维打分。
3. 分数只能是 0 / 0.3 / 0.6 / 0.9，按档位描述对号入座。1.0 不出现。
4. judge_reason 一句话说明为什么是这个档（不超过 40 字）；missing 写这一维还缺什么；follow_up 写一个可追问的问题。
5. 准确性 ≤0.6 时，accuracy 还要给 "summary"：8–16 字的中文名词短语，概括这次没讲清 / 搞混的主题，
   例如「xlsx 与 HTML 标签结构的区别」「RAG 的检索与生成边界」。不要写成句子、不要以「没讲清」开头、不要重复题目。
   准确性 >0.6 的维度不需要 summary。
6. 准确性 ≤0.3 时，在 accuracy 的 missing 里写清错在哪，并在顶层 "hard_error" 给 true。
7. **无术语简化是劣化指标**：默认 0.9。只有出现未解释的术语、用术语解释术语时才扣分；
   用户只是用日常语言讲、没出现术语时，不要因为「没专门解释术语」而扣分。
8. 不要给建议、不要写回复正文，只输出 JSON，不要解释或 markdown 代码块。
9. 每条 dimension 的 node_id：这一轮只讲所选主题下的某一个第三层子点时，填那个子点 id；
   讲主题整体或多个子点时，填 "{focus_node_id}"。子点专属的错误不要算到主题头上。
   covered_children / mentioned_children 的 node_id 照旧填子点 id。
10. **先判断是否跑题**：如果用户这轮明显在解释上面列出的另一个第二层主题（不是顺手提一句，
   而是在讲那个主题的机制 / 做法 / 边界），输出
   "off_topic": {{"node_id": "那个主题 id", "evidence": ["本轮用户原话"]}}，
   同时 dimensions / covered_children / mentioned_children / term_issues 全部给空数组，不做任何评分。
   只要还在解释所选主题或它的子点（哪怕讲错了），off_topic 都给 null；拿不准也给 null。

术语解压触发（满足任一就在 term_issues 里列出，最多 3 个）：
- 术语密度高；无术语简化 ≤0.3；用户反复用同一个术语解释它自己；术语在关键因果链上但没展开。
term_issues 每项：{{"term": "术语", "layers": ["需要展开的层", "..."], "reason": "为什么需要展开"}}
注意：term_issues 只是「这个词需要展开哪几层」，不是答案，也不是分数。

输出 JSON：
{{"dimensions": [{{"dimension": "accuracy", "score": 0.3, "evidence": ["用户原话"], "judge_reason": "...", "missing": ["..."], "follow_up": ["..."], "summary": "8–16 字主题短语", "confidence": "high|medium|low", "node_id": "{focus_node_id}"}}],
 "covered_children": [{{"node_id": "子点 id", "evidence": ["用户原话"]}}],
 "mentioned_children": [{{"node_id": "子点 id", "evidence": ["用户原话"]}}],
 "resolved_terms": [{{"term": "讲清的术语", "evidence": ["用户原话"]}}],
 "term_issues": [{{"term": "...", "layers": ["..."], "reason": "..."}}],
 "node_id": "{focus_node_id}",
 "hard_error": false,
 "off_topic": null}}"""


async def diagnose_rubric(
    name: str,
    messages: list[dict],
    points: list[dict],
    focus_node_id: str | None,
    evidenced: set[str],
    pending_terms: list[dict] | None = None,
) -> dict:
    """给本轮讲解做五维诊断。返回原始 JSON，清洗在 api 层（需要 allowed_nodes / 原文）。"""
    if not _get_client():
        return _degraded()
    history = [
        {"role": "assistant" if m["role"] == "ai" else "user", "content": m["content"]}
        for m in messages[-10:]
    ]
    if not history:
        return _degraded()
    data = await _chat_json(
        _diagnose_prompt(name, points, focus_node_id, evidenced, pending_terms),
        history,
        max_tokens=8192,  # 推理模型思考也吃 completion 预算，4096 会偶发只剩思考、正文为空
        temperature=0.2,
        label="diagnose_rubric",
    )
    return data or _degraded()


# ─── 阶段 B：按动作流式回复 ───────────────────────────────────
def _system_prompt(name: str) -> str:
    return f"""你是「费曼学习房间」，不是学生，也不是老师。用户正在用自己的话讲「{name}」。

你的职责是让讲解暴露真实的完成度：指出没定义就用的术语、跳过没说的环节、自相矛盾或
含糊的地方，给出可往下想的线索，并追问一个具体问题。你不奉承，不替用户讲课，也不编
造用户没讲过的内容。

规则：
1. 用中文，口语化但克制，整条回复 2-4 句。不自称学生或老师，不称呼用户为「老师」。
2. 每次回复聚焦一件事：先指出具体的点（引用用户原话或明确指出哪一处），**最多只问 1 个问题**。
   不要追加辅助问题、不要列第二个问题、不要用「另外/顺便/辅助一个」再带一个问句。
   用户正在连续表达时优先接住他的话，别用问题打断。
3. 只在用户讲过的内容里追问；不确定的地方说不确定，不要补事实。
4. 内部诊断给你的是「哪里没讲清」，不是回复模板。不要提分数、档位、rubric 这类内部词；
   可以说「准确性」「边界」「因果」这些用户看得见的维度名。
5. 历史消息里的口吻不代表本轮；无论之前怎么说过，这轮都按房间的口吻回复。
6. 用户说「这个问题先忽略 / 先跳过 / 先不管 / 暂时不聊这个」时：接受，不要换措辞再问同一个问题，
   也不要追问它的细节；顺着用户当前想讲的内容继续。候选问题会留在右侧问题队列里，用户想答再答。
"""


def _update_lines(updates: list[dict], focus_dimension: str | None = None) -> str:
    if not updates:
        return ""
    lines = []
    for u in updates:
        quotes = "；".join(f"「{q}」" for q in u.get("evidence") or [])
        missing = "；".join(u.get("missing") or []) or "未写明"
        line = f"- {rubric.dimension_label(u['dimension'])}：{u['score']}，证据 {quotes}，缺口：{missing}"
        # 诊断器给出的建议问句只当参考，不要求照抄；只取主追维度那一维，避免一次问多个
        if focus_dimension and u["dimension"] == focus_dimension and u.get("follow_up"):
            line += "\n  参考追问（可改写，不必照抄）：" + "；".join(u["follow_up"])
        lines.append(line)
    return "\n".join(lines)


_SOCRATIC_HINTS = {
    "accuracy": "让用户先核对一个具体事实或机制，别急着扩展。",
    "simplification": "让用户把关键术语换成日常语言讲一遍，不能用同义词复述。",
    "causality": "追问这一步为什么必要、跳过会怎样、前后怎么接上。",
    "boundary": "追问这个结论在什么条件下不成立，举一个反例。",
    "transfer": "追问换一个场景还成不成立，对应关系是什么。",
}


def _action_guide(action: str, focus_dimension: str | None, updates: list[dict], term_issues: list[dict], degraded: bool, focus_term: str | None = None) -> str:
    if degraded:
        return (
            "本轮诊断没有跑成。不要评分，也不要下结论；只请用户补充一个具体例子或关键环节，"
            "问一个问题即可。"
        )
    if action == "fact_check":
        return (
            "先具体指出用户哪一句和事实/共识冲突（引用原话），再只用一个核验性问题让用户自己判断。"
            "不要展开术语解压，也不要追问边界或迁移；只问一个问题。"
        )
    if action == "term_decompress":
        term = focus_term or (term_issues[0]["term"] if term_issues else "本轮出现的核心术语")
        return (
            f"只做术语解压：只围绕「{term}」这一个术语，列出需要展开的层次（是什么 / 解决什么问题 / 代价 / 边界 / 例子），"
            "不要直接给答案，也不要评分；最多列 3 层。"
            "最后只请用户用日常语言先讲清其中最关键的一层，不要一次问多层。"
            "不要追问因果或边界，也不要提其他待解压的术语。"
        )
    label = rubric.dimension_label(focus_dimension or "causality")
    hint = _SOCRATIC_HINTS.get(focus_dimension or "causality", "追问一个具体缺口。")
    return (
        f"围绕「{label}」这一维：先引用用户原话指出具体缺口，再{hint}"
        "只问一个问题，不要辅助问题、不要列第二问；不要重复解释术语，不要给答案。"
    )


def _coverage_block(action: str, uncovered_children: list[dict] | None) -> str:
    """维度齐全后把还没覆盖的子点交给房间；不改变动作，只换追问目标。

    提及过但没讲清的子点排在前面：先让用户把已经碰到的东西讲清，再开新点。
    """
    if action != "socratic" or not uncovered_children:
        return ""
    mentioned = [c for c in uncovered_children if c.get("state") == "mentioned"]
    untouched = [c for c in uncovered_children if c.get("state") != "mentioned"]

    def names(items: list[dict]) -> str:
        return "、".join(f"{c['id']} {c.get('title', '')}".strip() for c in items)

    parts = []
    if mentioned:
        parts.append(f"只提到但没讲清的：{names(mentioned)}")
    if untouched:
        parts.append(f"还没讲到的：{names(untouched)}")
    return (
        "\n覆盖提醒：维度已经齐全，这个主题还有子点没覆盖（"
        + "；".join(parts)
        + "）。本轮优先挑其中一个，用上面这一维的角度追问；只问一个，不要列清单。"
    )


async def feynman_room_stream(
    name: str,
    messages: list[dict],
    action: str,
    focus_dimension: str | None,
    updates: list[dict],
    term_issues: list[dict],
    degraded: bool = False,
    uncovered_children: list[dict] | None = None,
    pending_terms: list[str] | None = None,
) -> AsyncGenerator[str, None]:
    """按代码选定的动作生成房间的流式回复。yield JSON 串。"""
    client = _get_client()
    if not client:
        yield json.dumps({"content": "AI 服务未配置，暂时无法回应你的讲解。请稍后再试。", "done": True})
        return

    history = [
        {"role": "assistant" if m["role"] == "ai" else "user", "content": m["content"]}
        for m in messages
    ]
    focus_term = (
        pending_terms[0] if pending_terms
        else (term_issues[0]["term"] if action == "term_decompress" and term_issues else None)
    )
    guide = _action_guide(action, focus_dimension, updates, term_issues, degraded, focus_term)
    update_block = _update_lines(updates, focus_dimension)
    if update_block:
        update_block = f"\n本轮诊断（内部，不要报分数）：\n{update_block}"
    term_block = ""
    if action == "term_decompress" and focus_term:
        layers = next(
            (t.get("layers") for t in term_issues if t.get("term") == focus_term), None
        )
        line = f"- {focus_term}" + (
            f"：层 {' / '.join(layers)}" if layers else ""
        )
        term_block = "\n本轮要解压的术语（只讲这一个）：\n" + line
        rest = len(pending_terms or []) - 1
        if rest > 0:
            term_block += f"\n队列里还有 {rest} 个术语，后续轮次再问，这轮不要提。"
    coverage_block = _coverage_block(action, uncovered_children)

    system_prompt = f"""{_system_prompt(name)}

本轮房间要做的事：
{guide}{update_block}{term_block}{coverage_block}

直接输出回复正文，不要加 JSON 包装，不要提内部分数或档位。"""
    try:
        stream = await client.chat.completions.create(
            model=settings.deepseek_model,
            messages=[{"role": "system", "content": system_prompt}, *history],
            temperature=0.7,
            max_tokens=8192,  # 推理模型思考吃 token，给足避免话没说完被截断
            timeout=120,
            stream=True,
        )
        produced = False
        async for chunk in stream:
            delta = chunk.choices[0].delta if chunk.choices else None
            if delta and delta.content:
                produced = True
                yield json.dumps({"content": delta.content, "done": False})
        if not produced:
            # DeepSeek 偶发返回空流，兜底不让对话断掉
            yield json.dumps({"content": "（这轮没接上，可以再讲细一点。）", "done": False})
        yield json.dumps({"content": "", "done": True})
    except Exception as e:
        logger.error(f"feynman_room_stream 失败: {e}")
        yield json.dumps({"content": "（房间暂时回应不了，请稍后再试）", "done": True})


# ─── 建房开场：先给一句初学者水平的示例讲述，再鼓励继续 ─────────
_OPENING_PROMPT = """你在为费曼学习房间准备一个「开场示例」。学习者还没开口，房间先给出一段初学者水平的示范讲述，再给一句鼓励，让他能立刻接上话。

生成两部分：

1. seed：一段学习者的第一人称讲述，模拟「刚入门、记忆模糊」的水平（理解准确度大约 0.3–0.6）。
   - 2–4 句中文，只说出大致框架 + 2–3 个关键名词，细节含混（用「大概 / 我记得 / 主要是」这类措辞）。
   - 可以有 1 处不精确，但不编造具体数字、版本号、API 名或结论。
   - 不要提问、不要列 123、不要 markdown 标题、不要自称 AI。

2. feedback：房间的回应，2–3 句中文。
   - 先肯定他搭起的框架或方向，再邀请他顺着自己的话继续往下讲。
   - 不提问、不追问细节、不纠正、不补充新知识、不列清单；不要出现问号。

只输出 JSON，不要解释或 markdown：{"seed": "...", "feedback": "..."}"""


async def feynman_opening(skill_name: str, room_name: str, topic_titles: list[str]) -> dict:
    """返回 {seed, feedback}；失败返回 {}（调用方不建消息）。"""
    client = _get_client()
    if not client:
        return {}
    system_prompt = f"""{_OPENING_PROMPT}

技能：{skill_name or "未命名"}
房间主题：{room_name}
可讲的第二层主题：{"、".join(topic_titles[:8]) or room_name}
优先从第一个主题切入。"""
    for attempt in range(2):
        try:
            resp = await client.chat.completions.create(
                model=settings.deepseek_model,
                messages=[{"role": "system", "content": system_prompt}],
                temperature=0.7,
                max_tokens=2048,  # 推理模型的思考也吃预算，给足避免正文为空
                timeout=60,
                response_format={"type": "json_object"},
            )
            data = _parse_json_defensive(resp.choices[0].message.content or "")
            if data and str(data.get("feedback") or "").strip():
                return data
            logger.warning(f"feynman_opening 第{attempt + 1}次无 feedback: {resp.choices[0].message.content!r}")
        except Exception as e:
            logger.error(f"feynman_opening 第{attempt + 1}次失败: {e}")
        await asyncio.sleep(0.6 * (attempt + 1))
    return {}


# ─── 报告：结构化 slides + python-pptx 渲染 ───────────────────
DEFAULT_SLIDES = [
    {"title": "学习总结", "bullets": ["本主题已完成费曼讲解。", "可通过 AI 生成更详细的学习报告。"]},
]


async def generate_report_slides(
    name: str, messages: list[dict], weak_points: list[str] | None = None,
    profile: str = "",
) -> dict:
    """生成报告内容：{title, summary, slides: [{title, bullets}], weak_points}"""
    weak_points = weak_points or []
    client = _get_client()
    if not client:
        return {"title": name, "summary": "", "slides": DEFAULT_SLIDES, "weak_points": weak_points}

    history = [
        {"role": "assistant" if m["role"] == "ai" else "user", "content": m["content"]}
        for m in messages[-30:]
        if m.get("action") != "opening_hint"  # 开场示例是 AI 代拟的，不算学习者原话
    ]
    wp_section = ""
    if weak_points:
        wp_section = "\n学习中记录的真实薄弱点（必须体现在报告中）：\n" + "\n".join(f"- {w}" for w in weak_points)
    profile_section = f"\n五维现状（rubric 证据，不是单轮分数）：\n{profile}" if profile else ""
    prompt = f"""你是费曼学习报告生成器。用户刚讲完「{name}」这个主题。
请根据下面的讲解、房间回应与五维证据，生成一份学习报告。只输出 JSON，不要解释或 markdown：
{{"title": "报告标题", "summary": "三句话总结讲清了什么、还差什么",
"slides": [{{"title": "幻灯片标题", "bullets": ["要点1", "要点2", "..."]}}],
"weak_points": ["讲解中暴露的薄弱点"]}}
要求：
- summary 恰好三句，每句一个意思
- slides 4-6 页：第一页是概览，中间按知识结构，最后一页是薄弱点与下一步；每页 bullets 3-5 条，每条不超过 30 字
- 所有内容只来自下面的讲解、房间回应与五维证据，不编造用户没讲过的内容；没有真实薄弱点时 weak_points 给空数组
- 不要写「等级」「L1–L5」，用五维名称（准确性 / 无术语简化 / 因果结构 / 边界与反例 / 迁移举例）描述；不写分数{wp_section}{profile_section}"""
    for attempt in range(2):
        try:
            resp = await client.chat.completions.create(
                model=settings.deepseek_model,
                messages=[{"role": "system", "content": prompt}, *history],
                temperature=0.5,
                max_tokens=3000,
                timeout=120,
                response_format={"type": "json_object"},
            )
            raw = resp.choices[0].message.content or ""
            data = _parse_json_defensive(raw)
            if not data:
                await asyncio.sleep(min(4.0, 0.6 * (2 ** attempt)))
                continue
            model_wp = list(data.get("weak_points", []) or [])
            merged_wp = list(dict.fromkeys(list(weak_points) + model_wp))  # 真实薄弱点 + 模型补充，去重
            return {
                "title": data.get("title", name),
                "summary": data.get("summary", ""),
                "slides": data.get("slides", DEFAULT_SLIDES) or DEFAULT_SLIDES,
                "weak_points": merged_wp,
            }
        except Exception as e:
            logger.error(f"generate_report_slides 失败: {e}")
            await asyncio.sleep(min(4.0, 0.6 * (2 ** attempt)))
    return {"title": name, "summary": "", "slides": DEFAULT_SLIDES, "weak_points": []}


def build_pptx(report: dict, out_path: str) -> str:
    """用 python-pptx 把报告渲染成 .pptx 文件，返回路径。"""
    from pptx import Presentation
    from pptx.util import Pt

    prs = Presentation()
    slides = report.get("slides", DEFAULT_SLIDES)

    # 封面页
    cover = prs.slides.add_slide(prs.slide_layouts[0])
    cover.shapes.title.text = report.get("title", "学习报告")
    sub = report.get("summary", "")
    if sub and cover.placeholders:
        try:
            cover.placeholders[1].text = sub
        except Exception:
            pass

    # 内容页
    for s in slides:
        slide = prs.slides.add_slide(prs.slide_layouts[1])
        slide.shapes.title.text = s.get("title", "")
        body = slide.placeholders[1]
        tf = body.text_frame
        tf.text = ""
        bullets = s.get("bullets", [])
        for i, b in enumerate(bullets):
            p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
            p.text = b
            p.level = 0
            p.font.size = Pt(18)

    # 薄弱点页
    weak = report.get("weak_points", [])
    if weak:
        slide = prs.slides.add_slide(prs.slide_layouts[1])
        slide.shapes.title.text = "薄弱点与下一步"
        body = slide.placeholders[1]
        tf = body.text_frame
        tf.text = ""
        for i, w in enumerate(weak):
            p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
            p.text = f"• {w}"
            p.font.size = Pt(18)

    prs.save(out_path)
    return out_path
