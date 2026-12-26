import { test, expect } from "./fixtures";

test.describe("Navigation", () => {
  // 首访导览会在落地页 /resumes 自动弹出并盖住整个界面，先种上「已看过」标记
  test.beforeEach(async ({ page, authUser }) => {
    await page.addInitScript(
      (uid) => localStorage.setItem(`onboarding__tour__welcome__u${uid}`, "1"),
      authUser.id,
    );
  });

  test("navigates between all pages", async ({ page }) => {
    await page.goto("/resumes", { waitUntil: "networkidle" });

    // 页面正文里也可能有同名链接（如 JD 页引导去技能库），导航项一律限定在 nav 里点
    const nav = page.getByRole("navigation");

    // Resume list
    await expect(page.getByRole("heading", { name: "我的简历", exact: true })).toBeVisible({ timeout: 10000 });

    // JD Analysis（默认输入态）
    await nav.getByRole("link", { name: "JD 分析" }).click();
    await expect(page.getByRole("heading", { name: /JD 分析/ })).toBeVisible();
    await expect(page.getByPlaceholder("如：字节跳动")).toBeVisible();

    // Skill Library
    await nav.getByRole("link", { name: "技能库" }).click();
    await expect(page.getByRole("heading", { name: "技能库", exact: true })).toBeVisible();

    // Feynman rooms（侧栏入口，内测）
    await nav.getByRole("link", { name: "费曼学习（内测）" }).click();
    await expect(page.getByRole("heading", { name: "费曼学习房间", exact: true })).toBeVisible();

    // Truth library（面试鸭题库）
    await nav.getByRole("link", { name: "面试题库" }).click();
    await expect(page.getByRole("heading", { name: "面试题库", exact: true })).toBeVisible();

    // Study log（学习记录）
    await nav.getByRole("link", { name: "学习记录" }).click();
    await expect(page.getByRole("heading", { name: "学习记录", exact: true })).toBeVisible();

    // 模拟面试模块已删除（commit 47c37b5，可 revert），侧栏不再有入口
    await expect(nav.getByRole("link", { name: "模拟面试" })).toHaveCount(0);

    // Back to resume list
    await nav.getByRole("link", { name: "简历管理" }).click();
    await expect(page.getByRole("heading", { name: "我的简历", exact: true })).toBeVisible();
  });
});
