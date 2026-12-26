import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock api client
vi.mock("../core/api/client", () => ({
  api: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    del: vi.fn(),
  },
}));

import { useResumeStore } from "../core/stores/resumeStore";
import { api } from "../core/api/client";
import type { Resume } from "../core/models/resume";

describe("TC-STORE-RESUME-001: ResumeStore create resume", () => {
  beforeEach(() => {
    useResumeStore.setState({ resumes: [], currentResume: null, loading: false, error: null });
  });

  it("should create a resume", async () => {
    const mockResume = { id: 1, title: "新简历", template_id: 1, sections: {} as Resume["sections"], target_company: "", target_position: "", created_at: "", updated_at: "" };
    vi.mocked(api.post).mockResolvedValue(mockResume);

    const result = await useResumeStore.getState().createResume({ title: "新简历" });
    expect(result.id).toBe(1);
    expect(useResumeStore.getState().resumes.length).toBe(1);
  });
});

describe("TC-STORE-RESUME-002: ResumeStore update section", () => {
  beforeEach(() => {
    useResumeStore.setState({
      currentResume: { id: 1, title: "test", template_id: 1, sections: {} as Resume["sections"], target_company: "", target_position: "", created_at: "", updated_at: "" },
      resumes: [],
    });
  });

  it("should update resume sections", async () => {
    const updated = { id: 1, title: "test", template_id: 1, sections: { summary: { content: "hello" } }, target_company: "", target_position: "", created_at: "", updated_at: "" };
    vi.mocked(api.put).mockResolvedValue(updated);

    await useResumeStore.getState().updateResume(1, { sections: { summary: { content: "hello" } } });
    expect(useResumeStore.getState().currentResume?.sections.summary?.content).toBe("hello");
  });
});

describe("TC-STORE-RESUME-003: ResumeStore switch template", () => {
  it("should update template_id", async () => {
    useResumeStore.setState({
      currentResume: { id: 1, title: "test", template_id: 1, sections: {} as Resume["sections"], target_company: "", target_position: "", created_at: "", updated_at: "" },
    });
    const updated = { id: 1, title: "test", template_id: 2, sections: {} as Resume["sections"], target_company: "", target_position: "", created_at: "", updated_at: "" };
    vi.mocked(api.put).mockResolvedValue(updated);

    await useResumeStore.getState().updateResume(1, { template_id: 2 });
    expect(useResumeStore.getState().currentResume?.template_id).toBe(2);
  });
});

describe("TC-STORE-RESUME-004: 岗位版本列表与创建", () => {
  const base = { id: 1, title: "基础", template_id: 1, sections: {} as Resume["sections"], target_company: "", target_position: "", variant_count: 0, created_at: "", updated_at: "" };
  const variant = { ...base, id: 2, title: "基础 - 后端", parent_resume_id: 1, target_position: "后端", variant_count: 0 };

  beforeEach(() => {
    useResumeStore.setState({ resumes: [base], variants: [], currentResume: null, error: null });
  });

  it("fetchVariants 按 parent_id 拉取", async () => {
    vi.mocked(api.get).mockResolvedValue([variant]);
    await useResumeStore.getState().fetchVariants(1);
    expect(api.get).toHaveBeenCalledWith("/api/resumes?parent_id=1");
    expect(useResumeStore.getState().variants.map((v) => v.id)).toEqual([2]);
  });

  it("createVariant 追加到列表并给基础版本 variant_count +1", async () => {
    vi.mocked(api.post).mockResolvedValue(variant);
    const created = await useResumeStore.getState().createVariant(1, { target_position: "后端" });
    expect(api.post).toHaveBeenCalledWith("/api/resumes/1/variants", { target_position: "后端" });
    expect(created.id).toBe(2);
    expect(useResumeStore.getState().variants).toHaveLength(1);
    expect(useResumeStore.getState().resumes[0].variant_count).toBe(1);
  });

  it("deleteResume 同时移除 variants 里的条目", async () => {
    useResumeStore.setState({ variants: [variant] });
    vi.mocked(api.del).mockResolvedValue(undefined);
    await useResumeStore.getState().deleteResume(2);
    expect(useResumeStore.getState().variants).toEqual([]);
  });
});
