import { test, expect } from "./fixtures";

test.describe("JD Analysis", () => {
  test("shows JD analysis page with form elements", async ({ page }) => {
    await page.goto("/jd", { waitUntil: "networkidle" });

    // 页面默认就是输入态（左侧历史 + 右侧编辑器）
    await expect(page.getByRole("heading", { name: "JD 分析" })).toBeVisible();

    await expect(page.getByPlaceholder("如：字节跳动")).toBeVisible();
    await expect(page.getByPlaceholder("如：前端工程师")).toBeVisible();
    await expect(page.getByPlaceholder("在此粘贴职位描述（JD）…")).toBeVisible();

    await expect(page.getByRole("button", { name: "分析 JD" })).toBeVisible();
  });

  test("shows history rail", async ({ page }) => {
    await page.goto("/jd", { waitUntil: "networkidle" });

    // 历史常驻在输入态左侧，不藏在折叠面板里
    await expect(page.getByText("最近分析")).toBeVisible();
  });
});
