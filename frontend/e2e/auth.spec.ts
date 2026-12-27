import { test, expect } from "@playwright/test";

// 这个 spec 故意用未登录的 test（不从 ./fixtures 导入）：
// 它验证的就是「没 Cookie 时被挡到登录页」，自动登录会把要测的东西盖掉。
test.describe("Auth", () => {
  test("guest sees demo pages, protected pages redirect to login", async ({ page }) => {
    // 简历 / JD / 技能库对游客开放，展示示例数据
    await page.goto("/resumes", { waitUntil: "networkidle" });
    await expect(page).toHaveURL(/\/resumes$/);
    await expect(page.getByText("示例数据")).toBeVisible();
    await expect(page.getByRole("link", { name: /登录/ })).toBeVisible();

    // 点需要账号的功能 → 弹登录提示，不直接跳走
    await page.getByRole("button", { name: "+ 新建简历" }).click();
    await expect(page.getByText("登录后使用")).toBeVisible();
    await page.getByRole("button", { name: "继续浏览" }).click();
    await expect(page).toHaveURL(/\/resumes$/);

    // 其余功能页仍然要求登录
    await page.goto("/quiz", { waitUntil: "networkidle" });
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("button", { name: "登录", exact: true })).toBeVisible();
  });

  test("register from demo page, demo data cleared, logout, then login again", async ({ page }) => {
    const email = `e2e-auth-${Date.now()}@example.com`;
    const password = "e2e-password-123";

    // 游客停在技能库示例页，点功能 → 登录提示 → 注册 → 回到原页
    await page.goto("/skills", { waitUntil: "networkidle" });
    await expect(page.getByText("PostgreSQL")).toBeVisible();
    await page.getByTestId("skill-card").first().click();
    await expect(page.getByText("登录后使用")).toBeVisible();
    await page.getByRole("button", { name: "去登录 / 注册" }).click();

    await page.getByRole("button", { name: "有邀请码？注册新账号" }).click();
    await page.getByLabel("邮箱").fill(email);
    await page.getByLabel("密码").fill(password);
    await page.getByLabel("邀请码").fill("e2e-invite");
    await page.getByRole("button", { name: "注册", exact: true }).click();

    // 回到刚才的 /skills；示例技能被清掉，显示账号里的真实（空）技能库
    await expect(page).toHaveURL(/\/skills$/, { timeout: 10000 });
    await expect(page.locator('button[aria-label="用户中心"]')).toContainText(email);
    await expect(page.getByText("技能库为空")).toBeVisible();
    await expect(page.getByText("PostgreSQL")).toHaveCount(0);

    await page.locator('button[aria-label="用户中心"]').click();
    await page.getByRole("button", { name: "退出登录" }).click();
    await expect(page).toHaveURL(/\/login$/);

    await page.getByLabel("邮箱").fill(email);
    await page.getByLabel("密码").fill(password);
    await page.getByRole("button", { name: "登录", exact: true }).click();

    await expect(page).toHaveURL(/\/resumes$/, { timeout: 10000 });
    await expect(page.locator('button[aria-label="用户中心"]')).toContainText(email);
  });
});
