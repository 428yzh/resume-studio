"""讲解可读性评测：跑一次单元概述 / 深入讲解，量「说人话」指标。

用法（backend/ 下）：
    python scripts/eval_wording.py --skill-id 27 --step 3
    python scripts/eval_wording.py --skill-id 27 --step 3 --before d:/tmp/rag_step3_before.md

指标只量写法，不判断内容对错：平均句长、长句占比、术语密度、段落长度。
"""
from __future__ import annotations

import argparse
import asyncio
import json
import re
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.database.connection import async_session  # noqa: E402
from app.models.skill import Skill  # noqa: E402
from app.services import ai_service  # noqa: E402


def metrics(text: str) -> dict:
    lines = [line for line in text.splitlines() if not line.strip().startswith("|")]
    prose = "\n".join(lines)
    prose = re.sub(r"```.*?```", "", prose, flags=re.S)
    prose = re.sub(r"[#>*_`\-]", "", prose)
    body = re.sub(r"\s+", "", prose)
    sentences = [s for s in re.split(r"[。！？!?]", body) if s]
    long_sentences = [s for s in sentences if len(s) >= 40]
    paragraphs = [p for p in re.split(r"\n\s*\n", prose) if re.sub(r"\s+", "", p)]
    terms = re.findall(r"`[^`]+`|\b[A-Z][A-Za-z0-9@.]{1,}\b", text)
    return {
        "chars": len(text),
        "body_chars": len(body),
        "sentences": len(sentences),
        "avg_sentence_len": round(len(body) / max(1, len(sentences)), 1),
        "long_sentence_ratio": round(len(long_sentences) / max(1, len(sentences)), 3),
        "paragraphs": len(paragraphs),
        "avg_sentences_per_paragraph": round(len(sentences) / max(1, len(paragraphs)), 1),
        "term_density_per_1k": round(len(terms) / max(1, len(body)) * 1000, 1),
        "headings": text.count("\n##") + (1 if text.startswith("##") else 0),
    }


async def _generate(skill_id: int, step_number: int) -> tuple[str, dict]:
    async with async_session() as db:
        skill = await db.get(Skill, skill_id)
        if skill is None or not skill.learning_plan:
            raise SystemExit(f"技能 {skill_id} 不存在或没有学习计划")
        plan = json.loads(skill.learning_plan)
        step = next((s for s in plan.get("steps") or [] if s.get("step") == step_number), None)
        if step is None:
            raise SystemExit(f"技能 {skill_id} 没有第 {step_number} 单元")
        graph = json.loads(skill.knowledge_graph)["nodes"] if skill.knowledge_graph else []
        block = ai_service._find_nodes(graph, set(step.get("node_ids") or []))
        block_text = ai_service._render_graph_for_prompt(block) if block else ""
        result = await ai_service.explain_topic(
            skill.name,
            step_title=step.get("title", ""),
            step_description=step.get("description", ""),
            step_type=step.get("type", "concept"),
            required_level=plan.get("required_level", "熟悉"),
            graph_block=block_text,
            step_number=step_number,
        )
    return result["explanation"], {
        "skill": skill.name,
        "step": step_number,
        "title": step.get("title", ""),
        "required_level": plan.get("required_level", ""),
    }


async def main() -> None:
    parser = argparse.ArgumentParser(description="讲解可读性评测")
    parser.add_argument("--skill-id", type=int, required=True)
    parser.add_argument("--step", type=int, default=1)
    parser.add_argument("--before", default="", help="改前的 markdown 文件，用来对比")
    parser.add_argument("--out", default="tests/evals/explain")
    args = parser.parse_args()

    text, meta = await _generate(args.skill_id, args.step)
    after = metrics(text)
    before = metrics(Path(args.before).read_text(encoding="utf-8")) if args.before else None

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    (out / f"{args.skill_id}-step{args.step}-{stamp}.md").write_text(text, encoding="utf-8")
    (out / f"{args.skill_id}-step{args.step}-{stamp}.json").write_text(
        json.dumps({"meta": meta, "metrics": after, "before": before}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    names = list(after)
    print(f"{'指标':<28}{'改前':>10}{'改后':>10}" if before else f"{'指标':<28}{'值':>10}")
    for name in names:
        if before:
            print(f"{name:<30}{before[name]:>10}{after[name]:>10}")
        else:
            print(f"{name:<30}{after[name]:>10}")
    print(f"\n生成内容：{out / f'{args.skill_id}-step{args.step}-{stamp}.md'}")


if __name__ == "__main__":
    asyncio.run(main())
