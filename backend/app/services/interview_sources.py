"""外部面试题源：GitHub 题库 README + 牛客搜索页内嵌 JSON。

只拿公开页面，不登录。抓到的题目统一成
{source, source_id, question, context, post_title, post_url}，
后接 truth_sync 的 AI 讲解生成。
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import json
import logging
import re
from urllib.parse import quote

import httpx

logger = logging.getLogger(__name__)

_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    )
}
_TIMEOUT = 20

_QUESTION_MARK = re.compile(
    r"(\?|？|什么|如何|为什么|怎么|区别|哪些|是否|原理|作用|优缺点|面试|介绍一下|说说|"
    r"what |how |why |when |which |difference|explain)",
    re.I,
)
_SKIP = (
    "目录", "table of contents", "license", "contributing", "贡献",
    "star", "http", "<img", "|", "```", "![",
)
_SENTENCE_SPLIT = re.compile(r"[。！？；\n]+")

# 技能名 → 检索词。GitHub/牛客的结果必须命中其中一个，避免把无关仓库/面经抓进来。
_ALIASES: dict[str, tuple[str, ...]] = {
    "提示词": ("prompt", "提示词"),
    "rag": ("rag", "retrieval", "检索"),
    "知识库": ("rag", "retrieval", "knowledge", "知识库"),
    "transformer": ("transformer",),
    "multiagent": ("multi-agent", "multi agent", "agent"),
    "harness": ("harness",),
    "mcp": ("mcp", "model context protocol"),
    "pandas": ("pandas",),
    "xmind": ("xmind",),
    "prd": ("prd", "product", "产品"),
    "产品原型": ("prototype", "product", "产品"),
    "计算机网络": ("network", "网络"),
    "操作系统": ("operating system", "操作系统"),
}


def skill_tokens(skill_name: str) -> tuple[str, ...]:
    low = (skill_name or "").lower()
    for key, values in _ALIASES.items():
        if key in low:
            return values
    return tuple(
        token for token in re.split(r"[^a-zA-Z0-9一-鿿]+", low)
        if len(token) >= 2
    )


def _clean_line(line: str) -> str:
    text = re.sub(r"^[#*\-\d\.\s]+", "", line or "")
    text = re.sub(r"[*_`>\[\]()]", "", text)
    return re.sub(r"\s+", " ", text).strip()


def is_question(text: str) -> bool:
    if not (8 <= len(text) <= 140):
        return False
    low = text.lower()
    if any(token in low for token in _SKIP):
        return False
    if not _QUESTION_MARK.search(text):
        return False
    # 必须是问句：以问号结尾，或以疑问词开头。README 里的教程句/目录行不要。
    return bool(
        text.endswith("?") or text.endswith("？")
        or re.match(
            r"^(what|how|why|when|which|who|explain|describe|compare|"
            r"什么|如何|为什么|怎么|区别|哪些|是否|介绍|说说|聊聊)",
            text,
            re.I,
        )
    )


def parse_markdown_questions(markdown: str, limit: int = 15) -> list[dict]:
    """从 README / 文章 markdown 里抽问题行；答案取问题后到下一个标题前。"""
    lines = (markdown or "").splitlines()
    out: list[dict] = []
    for i, line in enumerate(lines):
        question = _clean_line(line)
        if not is_question(question):
            continue
        context_lines: list[str] = []
        for nxt in lines[i + 1: i + 10]:
            if nxt.lstrip().startswith("#"):
                break
            cleaned = _clean_line(nxt)
            if cleaned:
                context_lines.append(cleaned)
                if len(" ".join(context_lines)) >= 600:
                    break
        out.append({"question": question, "context": " ".join(context_lines)[:800]})
        if len(out) >= limit:
            break
    return out


def parse_nowcoder_content(content: str, limit: int = 8) -> list[dict]:
    """牛客搜索页的正文片段：按句号/换行切，挑像问题的句子。"""
    out: list[dict] = []
    for sentence in re.findall(r"[^。！？；\n]+[。！？；]?", content or ""):
        question = _clean_line(sentence)
        if not is_question(question):
            continue
        out.append({"question": question, "context": content.strip()[:800]})
        if len(out) >= limit:
            break
    return out


def _normalize(question: str) -> str:
    return re.sub(r"[\s\W_]+", "", question or "").lower()


def _source_id(source: str, key: str, question: str) -> str:
    digest = hashlib.sha1(_normalize(question).encode("utf-8")).hexdigest()[:12]
    return f"{source}:{key}:{digest}"


async def fetch_github(skill_name: str, limit: int = 15) -> list[dict]:
    """搜 GitHub 题库仓库，读 README；拿不到就返回空。"""
    tokens = skill_tokens(skill_name)
    out: list[dict] = []
    try:
        async with httpx.AsyncClient(headers=_HEADERS, timeout=_TIMEOUT, follow_redirects=True) as client:
            res = await client.get(
                "https://api.github.com/search/repositories",
                params={"q": f"{skill_name} interview questions", "per_page": 5, "sort": "stars"},
            )
            if res.status_code != 200:
                logger.info("GitHub 搜索不可用 %s（%s）", skill_name, res.status_code)
                return []
            repos = (res.json().get("items") or [])[:3]
            for repo in repos:
                full_name = repo.get("full_name") or ""
                if not full_name:
                    continue
                # raw.githubusercontent.com 经常超时；走 api.github.com 的 readme 接口拿 base64
                readme = await client.get(f"https://api.github.com/repos/{full_name}/readme")
                if readme.status_code != 200:
                    continue
                try:
                    content = base64.b64decode(readme.json().get("content") or "").decode("utf-8", "ignore")
                except Exception:
                    continue
                content_low = content.lower()
                if tokens and not any(token in content_low for token in tokens):
                    continue
                for item in parse_markdown_questions(content, limit=8):
                    if tokens and not any(token in item["question"].lower() for token in tokens):
                        continue
                    out.append({
                        "source": "github",
                        "source_id": _source_id("github", full_name, item["question"]),
                        "question": item["question"],
                        "context": item["context"],
                        "post_title": f"GitHub · {full_name}"[:300],
                        "post_url": repo.get("html_url") or f"https://github.com/{full_name}",
                    })
                    if len(out) >= limit:
                        return out
    except Exception as e:
        logger.info("GitHub 源失败（%s）：%s", skill_name, e)
    return out


async def fetch_nowcoder(skill_name: str, limit: int = 8) -> list[dict]:
    """牛客搜索页内嵌 window.__INITIAL_STATE__；只取公开片段。"""
    tokens = skill_tokens(skill_name)
    out: list[dict] = []
    try:
        async with httpx.AsyncClient(headers=_HEADERS, timeout=_TIMEOUT, follow_redirects=True) as client:
            res = await client.get(
                "https://www.nowcoder.com/search",
                params={"query": f"{skill_name} 面试题", "type": "post"},
            )
            if res.status_code != 200:
                return []
            match = re.search(r"window\.__INITIAL_STATE__=(\{.*?\});", res.text)
            if not match:
                return []
            data = json.loads(match.group(1))
            posts: list[dict] = []

            def walk(node):
                if isinstance(node, dict):
                    if isinstance(node.get("content"), str) and node.get("title") and len(node["content"]) > 100:
                        posts.append(node)
                    for value in node.values():
                        walk(value)
                elif isinstance(node, list):
                    for value in node:
                        walk(value)

            walk(data)
            seen: set[str] = set()
            for post in posts[:6]:
                pid = str(post.get("id") or post.get("uuid") or "")
                title = str(post.get("title") or "").strip()
                haystack = f"{title} {post.get('content') or ''}".lower()
                if tokens and not any(token in haystack for token in tokens):
                    continue
                for item in parse_nowcoder_content(post.get("content") or "", limit=4):
                    if tokens and not any(token in item["question"].lower() for token in tokens):
                        continue
                    key = _normalize(item["question"])
                    if key in seen:
                        continue
                    seen.add(key)
                    out.append({
                        "source": "nowcoder",
                        "source_id": _source_id("nowcoder", pid or title, item["question"]),
                        "question": item["question"],
                        "context": item["context"],
                        "post_title": f"牛客 · {title}"[:300],
                        "post_url": f"https://www.nowcoder.com/discuss/{pid}" if pid else "https://www.nowcoder.com/",
                    })
                    if len(out) >= limit:
                        return out
    except Exception as e:
        logger.info("牛客源失败（%s）：%s", skill_name, e)
    return out


async def fetch_external_questions(skill_name: str, limit: int = 20) -> list[dict]:
    """GitHub + 牛客并发；按题目文本去重。"""
    github, nowcoder = await asyncio.gather(
        fetch_github(skill_name, limit=limit),
        fetch_nowcoder(skill_name, limit=max(4, limit // 2)),
    )
    out: list[dict] = []
    seen: set[str] = set()
    for item in [*github, *nowcoder]:
        key = _normalize(item["question"])
        if not key or key in seen:
            continue
        seen.add(key)
        out.append(item)
        if len(out) >= limit:
            break
    return out
