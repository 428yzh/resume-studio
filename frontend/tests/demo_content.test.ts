import { describe, it, expect } from "vitest";
import {
  DEMO_FEYNMAN_ROOM,
  DEMO_FEYNMAN_TOPICS,
  DEMO_JD,
  DEMO_JD_ANALYSES,
  DEMO_RESUME,
  DEMO_SKILLS,
  DEMO_TEMPLATES,
} from "../core/demo/demoContent";
import { statusOf } from "../core/models/skill";
import { calculateResumeProgress } from "../core/services/resumeService";

/* 示例数据是游客能看到的全部内容：id 撞上真实数据、字段缺一块，
   页面不会报错，只会安静地显示成空/错乱。用不变量钉住 */
describe("TC-DEMO-001: 游客示例数据", () => {
  it("所有 id 都是负数，登录后据此清示例，永不撞真实主键", () => {
    const ids = [
      ...DEMO_TEMPLATES.map((t) => t.id),
      ...DEMO_SKILLS.map((s) => s.id),
      ...DEMO_JD_ANALYSES.map((a) => a.id),
      ...DEMO_FEYNMAN_TOPICS.map((t) => t.id),
      DEMO_RESUME.id,
      DEMO_JD.id,
      DEMO_FEYNMAN_ROOM.id,
    ];
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) expect(id).toBeLessThan(0);
  });

  it("示例简历的五个必需区块都有内容（卡片显示 100%）", () => {
    const keys = ["header", "summary", "experience", "education", "skills"];
    expect(calculateResumeProgress(DEMO_RESUME, keys)).toBe(100);
    expect(DEMO_TEMPLATES.some((t) => t.id === DEMO_RESUME.template_id)).toBe(true);
  });

  it("技能卡片覆盖四种状态（无图谱 / 大部分未测 / 有缺口 / 可信）", () => {
    const statuses = new Set(DEMO_SKILLS.map((s) => statusOf(s.graph_summary)));
    expect(statuses).toEqual(new Set(["none", "untested", "gap", "ok"]));
  });

  it("JD 历史里包含当前详情，解读按五个维度给全", () => {
    expect(DEMO_JD_ANALYSES.some((a) => a.id === DEMO_JD.id)).toBe(true);
    expect(DEMO_JD.tech_stack.length).toBeGreaterThan(0);
    const insights = (DEMO_JD.analysis_result as { insights?: { title: string; content: string }[] }).insights ?? [];
    expect(insights.map((i) => i.title)).toEqual([
      "业务在做什么", "团队缺什么人", "职级与经验要求", "薪资范围暗示的定位", "岗位的真实产出",
    ]);
    for (const i of insights) expect(i.content.length).toBeGreaterThan(10);
  });

  it("费曼示例房间：子点都挂在存在的主题上，覆盖 / 证据的节点 id 都能对上", () => {
    const room = DEMO_FEYNMAN_ROOM;
    expect(DEMO_FEYNMAN_TOPICS.some((t) => t.id === room.id)).toBe(true);

    const topicIds = new Set(room.knowledge_points.filter((p) => !p.parent_id).map((p) => p.id));
    const childIds = new Set(
      room.knowledge_points.filter((p) => p.parent_id).map((p) => p.id),
    );
    expect(topicIds.size).toBeGreaterThan(0);
    for (const p of room.knowledge_points) {
      if (p.parent_id) expect(topicIds.has(p.parent_id)).toBe(true);
    }
    // 覆盖率只数第三层子点，父主题 id 混进来就永远算不满
    for (const id of [...room.covered_points, ...room.mentioned_points]) {
      expect(childIds.has(id)).toBe(true);
    }
    for (const e of room.evidence) {
      if (e.node_id) expect(topicIds.has(e.node_id)).toBe(true);
    }
    for (const p of room.problems) expect(p.topic_id).toBe(room.id);
    expect(room.messages.length).toBeGreaterThan(0);
  });
});
