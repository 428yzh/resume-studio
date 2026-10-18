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

    // JD Analysis（输入表单默认折叠，需展开）
    await nav.getByRole("link", { name: "JD 分析" }).click();
    await expect(page.getByRole("heading", { name: "JD 分析", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "+ 新建分析" }).click();
    await expect(page.getByPlaceholder("公司名称（选填）")).toBeVisible();

    // Skill Library
    await nav.getByRole("link", { name: "技能库" }).click();
    await expect(page.getByRole("heading", { name: "技能库", exact: true })).toBeVisible();

    // Feynman rooms（入口在技能库页头）
    await page.getByRole("button", { name: "费曼复习" }).click();
    await expect(page.getByRole("heading", { name: /费曼教学/ })).toBeVisible();

    // Quiz list
    await nav.getByRole("link", { name: "面试题库" }).click();
    await expect(page.getByRole("heading", { name: "面试题库", exact: true })).toBeVisible();

    // Mock interview list
    await nav.getByRole("link", { name: "模拟面试" }).click();
    await expect(page.getByRole("heading", { name: "模拟面试", exact: true })).toBeVisible();

    // Back to resume list
    await nav.getByRole("link", { name: "简历管理" }).click();
    await expect(page.getByRole("heading", { name: "我的简历", exact: true })).toBeVisible();
  });
});
