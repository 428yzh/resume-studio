"""面试鸭（Mianshiya）客户端：只包三个用得上的公开接口。

不用那个 npm MCP：它是 stdio + 只吐 markdown，后端还得装 Node；
这里直接调同一个公开 API（搜索/题库/题目），并自己抓题目页拿答案节选。

免费用户只能看到答案的前 100–200 字（页面替掉正文写「点击登录查看完整内容」），
所以「原文」只有节选，完整答案由 AI 生成。
"""
import html
import logging
import re
import time

import httpx

logger = logging.getLogger(__name__)

API_BASE = "https://api.mianshiya.com"
WEB_BASE = "https://www.mianshiya.com"
_TIMEOUT = 30
_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    )
}
_BANK_TTL = 600  # 题库列表 361 条，10 分钟内不重复拉
_bank_cache: dict = {"at": 0.0, "items": []}


class MianshiyaError(RuntimeError):
    """接口不可达 / 返回异常 —— 抓取任务据此报错，不静默吞。"""


async def _post(path: str, body: dict) -> dict:
    try:
        async with httpx.AsyncClient(headers=_HEADERS, timeout=_TIMEOUT) as client:
            res = await client.post(f"{API_BASE}{path}", json=body)
            res.raise_for_status()
            data = res.json()
    except (httpx.HTTPError, ValueError) as e:
        raise MianshiyaError(f"面试鸭接口调用失败：{e}") from e
    if data.get("code") != 0:
        raise MianshiyaError(f"面试鸭接口返回异常：code={data.get('code')}")
    return data.get("data") or {}


async def list_banks() -> list[dict]:
    """全部题库（约 361 个）。超出 TTL 才真的请求。"""
    if _bank_cache["items"] and time.monotonic() - _bank_cache["at"] < _BANK_TTL:
        return _bank_cache["items"]
    items: list[dict] = []
    for page in (1, 2):
        data = await _post("/api/question_bank/list/page/vo", {"current": page, "pageSize": 200})
        items += [r for r in (data.get("records") or []) if r.get("id") and r.get("title")]
    _bank_cache.update(at=time.monotonic(), items=items)
    return items


# 常见技术方向 → 题目标签关键词（宽泛词兜底）。技术选项本身是技能库里的技能名，
# 具体技术（React / Redis / DeepSeek Harness）走 tech_keywords 的原样匹配，不查这张表。
_TECH_KEYWORDS: dict[str, tuple[str, ...]] = {
    "前端": ("前端", "React", "Vue", "JavaScript", "TypeScript", "CSS", "HTML",
             "浏览器", "ES6", "Webpack", "Vite", "Node"),
    "后端": ("后端", "Java", "Go", "Python", "MySQL", "Redis", "Spring", "数据库",
             "操作系统", "网络", "微服务", "消息队列"),
    "算法": ("算法", "数据结构", "链表", "树", "动态规划", "排序", "字符串", "数组", "哈希"),
    "测试": ("测试", "软件测试", "自动化测试"),
    "客户端": ("客户端", "Android", "iOS", "Flutter", "React Native", "小程序"),
    "数据": ("数据", "大数据", "数据分析", "SQL", "数据仓库"),
}


def pick_banks(banks: list[dict], company: str, tech: str, limit: int = 2) -> list[dict]:
    """挑要抓的题库。有公司优先公司题库；没公司退到技术专题题库。"""
    company = (company or "").strip()
    if company:
        exact, loose = [], []
        for bank in banks:
            title = bank.get("title") or ""
            if title == f"{company}面试题":
                exact.append(bank)
            elif company in title or (len(company) >= 4 and company[:2] in title):
                loose.append(bank)
        return (exact or loose)[:limit]
    keywords = tech_keywords(tech)
    # 不按 choiceNum 过滤：技术题库的 choiceNum 常为 0（它统计的是选择题），
    # 但题库里仍然有面试题（如「RAG 检索增强生成面试题」）。
    hits = [
        bank for bank in banks
        if keywords and _matches(f"{bank.get('title') or ''} {' '.join(bank.get('tagList') or [])}", keywords)
    ]
    hits.sort(key=lambda b: b.get("choiceNum") or 0, reverse=True)
    return hits[:limit]


def tech_keywords(tech: str) -> tuple[str, ...]:
    """技术名 → 题目标签关键词。选项来自技能库（技能名就是具体技术，不分类）：
    认识的宽泛方向查表；其余按名字原样匹配，多词名再拆词
    （DeepSeek Harness 也认 DeepSeek）。抓取选题库和只读库筛选共用这一处。"""
    tech = (tech or "").strip()
    if not tech:
        return ()
    if tech in _TECH_KEYWORDS:
        return _TECH_KEYWORDS[tech]
    words = [w for w in re.split(r"[\s/,、]+", tech) if len(w) >= 2 and w != tech]
    return (tech, *words)


def _contains(haystack: str, keyword: str) -> bool:
    """中文按子串；ASCII 按词边界（Go 不该命中 Django）。两边都已小写。"""
    if keyword.isascii():
        return re.search(rf"(?<![a-z0-9]){re.escape(keyword)}(?![a-z0-9])", haystack) is not None
    return keyword in haystack


def _matches(haystack: str, keywords: tuple[str, ...]) -> bool:
    text = (haystack or "").lower()
    return any(_contains(text, k.lower()) for k in keywords)


def matches_tech(tags: list[str], tech: str, title: str = "") -> bool:
    """题目是否属于这个技术：标签 + 题干一起看，和抓取时的判定同一口径。"""
    if not tech:
        return True
    return _matches(f"{title} {' '.join(tags or [])}", tech_keywords(tech))


def _question_matches(question: dict, tech: str, bank_title: str) -> bool:
    if not tech or tech.lower() in (bank_title or "").lower():
        return True
    haystack = f"{question.get('title') or ''} {' '.join(question.get('tagList') or [])}"
    return _matches(haystack, tech_keywords(tech))


async def bank_questions(bank_id: str, tech: str, bank_title: str, limit: int) -> list[dict]:
    """拉题库里的题（按技术标签筛）。题库最多几千题，一次 200，够 limit 就停。"""
    out: list[dict] = []
    page = 1
    while len(out) < limit and page <= 10:
        data = await _post(
            "/api/question_bank/list_question",
            {"questionBankId": bank_id, "current": page, "pageSize": 200},
        )
        records = data.get("records") or []
        if not records:
            break
        out += [
            r for r in records
            if r.get("id") and r.get("title") and _question_matches(r, tech, bank_title)
        ]
        # total 是字符串（"1003"），别直接和 int 比
        if len(records) < 200 or page * 200 >= int(data.get("total") or 0):
            break
        page += 1
    return out[:limit]


def question_url(question_id: str) -> str:
    return f"{WEB_BASE}/question/{question_id}"


def bank_url(bank_id: str) -> str:
    return f"{WEB_BASE}/bank/{bank_id}"


_EXCERPT_END = ("点击登录查看完整内容", "分享最高赚", "登录后可查看答案", "去登录")


def extract_excerpt(page_html: str) -> str:
    """从题目页抽出免费可见的答案节选。

    页面结构：… 隐藏答案 / 回答重点 / <节选> / 点击登录查看完整内容 …
    节选本身就是截断在句中的，原样保留，不补不猜。
    """
    body = re.sub(r"<(script|style)[^>]*>.*?</\1>", "", page_html or "", flags=re.S)
    text = html.unescape(re.sub(r"<[^>]+>", "\n", body))
    lines = [line.strip() for line in text.split("\n") if line.strip()]
    start = next((i for i, line in enumerate(lines) if line in ("隐藏答案", "回答重点")), None)
    if start is None:
        return ""
    out: list[str] = []
    for line in lines[start + 1:]:
        if any(marker in line for marker in _EXCERPT_END):
            break
        if line in ("回答重点", "扩展知识"):
            continue
        out.append(line)
    return "\n".join(out).strip()[:600]


async def fetch_excerpt(question_id: str) -> str:
    """题目页是 SSR，直接 GET 就能拿到节选；拿不到返回空串（不影响 AI 生成）。"""
    try:
        async with httpx.AsyncClient(headers=_HEADERS, timeout=_TIMEOUT, follow_redirects=True) as client:
            res = await client.get(question_url(question_id))
            res.raise_for_status()
            return extract_excerpt(res.text)
    except httpx.HTTPError as e:
        logger.warning(f"面试鸭节选抓取失败 {question_id}: {e}")
        return ""
