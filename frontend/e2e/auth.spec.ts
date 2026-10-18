import { test, expect } from "@playwright/test";

// 这个 spec 故意用未登录的 test（不从 ./fixtures 导入）：
// 它验证的就是「没 Cookie 时被挡到登录页」，自动登录会把要测的东西盖掉。
test.describe("Auth", () => {
  test("unauthenticated visit redirects to login", async ({ page }) => {
    await page.goto("/resumes", { waitUntil: "networkidle" });
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole("button", { name: "登录", exact: true })).toBeVisible();
  });

  test("register with invite code, logout, then login again", async ({ page }) => {
    const email = `e2e-auth-${Date.now()}@example.com`;
    const password = "e2e-password-123";

    await page.goto("/login", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "有邀请码？注册新账号" }).click();
    await page.getByLabel("邮箱").fill(email);
    await page.getByLabel("密码").fill(password);
    await page.getByLabel("邀请码").fill("e2e-invite");
    await page.getByRole("button", { name: "注册", exact: true }).click();

    await expect(page).toHaveURL(/\/resumes$/, { timeout: 10000 });
    await expect(page.locator("summary")).toContainText(email);

    // 去没导览的页面点退出，避免 welcome 导览的聚光灯盖住导航栏
    await page.goto("/skills", { waitUntil: "networkidle" });
    await page.locator("summary").click();
    await page.getByRole("button", { name: "退出登录" }).click();
    await expect(page).toHaveURL(/\/login$/);

    await page.getByLabel("邮箱").fill(email);
    await page.getByLabel("密码").fill(password);
    await page.getByRole("button", { name: "登录", exact: true }).click();

    await expect(page).toHaveURL(/\/resumes$/, { timeout: 10000 });
    await expect(page.locator("summary")).toContainText(email);
  });
});
