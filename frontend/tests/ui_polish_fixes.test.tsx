import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { skillCategoryOptions } from "@core/models/skill";
import { TOURS } from "@core/services/onboarding";
import { UserMenu } from "@web/components/Layout";

describe("Bug2: 空技能库也能选分类", () => {
  it("新建技能的分类选项来自内置默认分类，不依赖已有技能", () => {
    const opts = skillCategoryOptions([]);
    expect(opts.length).toBeGreaterThanOrEqual(4);
    expect(opts).toContain("前端");
    expect(opts).toContain("后端");
    expect(opts).toContain("数据库");
    expect(opts).toContain("工具");
  });

  it("已有分类并入选项、去重，保留自定义分类", () => {
    const opts = skillCategoryOptions(["前端", "工程化", "", "工程化"]);
    expect(opts.filter((c) => c === "前端").length).toBe(1);
    expect(opts).toContain("工程化");
    expect(opts).not.toContain("");
  });
});

describe("Bug4: 首访导览不再提已下线的模拟面试", () => {
  it("welcome 导览所有步骤文案不含「模拟面试 / 模拟考试 / AI 面试官」", () => {
    const text = TOURS.welcome.map((s) => `${s.title} ${s.body}`).join("\n");
    expect(text).not.toContain("模拟面试");
    expect(text).not.toContain("模拟考试");
    expect(text).not.toContain("AI 面试官");
  });

  it("welcome 的题库步骤标题是「面试题库」", () => {
    const quizStep = TOURS.welcome.find((s) => s.anchor === "nav-quiz");
    expect(quizStep?.title).toBe("面试题库");
    expect(quizStep?.body).toContain("真题");
  });
});

describe("Bug3: 用户中心弹窗点空白 / Esc 关闭", () => {
  let host: HTMLDivElement;
  let root: Root;

  const render = (onLogout = () => {}) =>
    act(() => {
      root.render(
        <MemoryRouter>
          <UserMenu
            email="demo@zhishu.app"
            plan="trial"
            isOwner={false}
            collapsed={false}
            onRedeem={() => {}}
            onLogout={onLogout}
          />
        </MemoryRouter>,
      );
    });

  const openMenu = () => {
    const btn = host.querySelector('button[aria-label="用户中心"]') as HTMLButtonElement;
    expect(btn).toBeTruthy();
    act(() => btn.click());
  };

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it("点击菜单外空白区域关闭菜单", () => {
    render();
    openMenu();
    expect(host.querySelector('[role="menu"]')).toBeTruthy();

    act(() => {
      document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    });
    expect(host.querySelector('[role="menu"]')).toBeNull();
  });

  it("按 Esc 关闭菜单", () => {
    render();
    openMenu();
    expect(host.querySelector('[role="menu"]')).toBeTruthy();

    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    expect(host.querySelector('[role="menu"]')).toBeNull();
  });

  it("点菜单内「退出登录」触发回调并关闭菜单", () => {
    const onLogout = vi.fn();
    render(onLogout);
    openMenu();
    const btn = Array.from(host.querySelectorAll('[role="menu"] button')).find((b) =>
      b.textContent?.includes("退出登录"),
    ) as HTMLButtonElement;
    expect(btn).toBeTruthy();
    act(() => btn.click());
    expect(onLogout).toHaveBeenCalledTimes(1);
    expect(host.querySelector('[role="menu"]')).toBeNull();
  });
});
