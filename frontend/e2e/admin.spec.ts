import { test, expect } from "./fixtures";

// 站主看管理后台：e2e 库里第一个注册用户 = OWNER_USER_ID（默认 1）
test("owner sees admin dashboard", async ({ page }) => {
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "管理后台" })).toBeVisible();
  await expect(page.getByText("AI 闸门")).toBeVisible();
  await expect(page.getByText("VIP 兑换码")).toBeVisible();
  await expect(page.getByText("今日 AI 调用")).toBeVisible();
});
