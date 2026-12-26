"""TC-DEDUPE：题目去重口径 + 合并计划（不碰数据库）。"""
import json

from app.services.question_dedupe import dedupe_plan, normalize_question


def test_normalize_ignores_space_punct_case():
    assert normalize_question(" 讲一下  HTTP 缓存？") == normalize_question("讲一下HTTP缓存")
    assert normalize_question("React vs Vue") == normalize_question("react  VS  vue")
    assert normalize_question("讲一下 HTTP 缓存") != normalize_question("讲一下 浏览器缓存")


def test_dedupe_plan_prefers_answer_then_merges_state():
    rows = [
        {"id": 1, "answer_ai": "", "note": "", "favorite": False, "familiar": False,
         "review_count": 0, "review_interval": 0, "review_ease": 2.5, "review_due": None,
         "last_reviewed_at": None, "tech_tags": json.dumps(["前端"]), "difficulty": "medium",
         "sort_order": 3, "source_question_id": "a", "round": "", "answer_original": ""},
        {"id": 7, "answer_ai": "答案", "note": "我的笔记", "favorite": True, "familiar": True,
         "review_count": 4, "review_interval": 6, "review_ease": 2.7, "review_due": None,
         "last_reviewed_at": None, "tech_tags": json.dumps(["网络"]), "difficulty": "hard",
         "sort_order": 5, "source_question_id": "b", "round": "", "answer_original": "原文"},
    ]
    keeper, merged = dedupe_plan(rows)
    assert keeper == 1  # 有答案的那条
    assert merged["answer_ai"] == "答案"
    assert merged["note"] == "我的笔记"
    assert merged["favorite"] and merged["familiar"]
    assert merged["review_count"] == 4
    assert merged["difficulty"] == "hard"
    assert json.loads(merged["tech_tags"]) == ["前端", "网络"]
    assert merged["sort_order"] == 3  # 保留最早的展示顺序
    assert merged["answer_original"] == "原文"
