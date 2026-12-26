import { test, expect } from "./fixtures";

/** 学习记录页：日历 + 当天板块时长。数据通过真实接口种，页面只读。
 *  同一 bucket 会被服务端累加，重复跑不影响标签断言。 */
test.describe("Study Log", () => {
  test("侧栏入口可进；当天板块时长出现在详情里", async ({ page }) => {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const label = `E2E 单元「向量检索」${now.getTime()}`;

    const res = await page.request.post("/api/study/time", {
      data: { day, bucket_key: "unit:1:1", label, seconds: 60 },
    });
    expect(res.status()).toBe(204);

    await page.goto("/study");
    await expect(page.getByRole("heading", { name: "学习记录" })).toBeVisible();
    await expect(page.getByText(label)).toBeVisible({ timeout: 5000 });
    await expect(page.getByText("单元学习", { exact: true })).toBeVisible();
    await expect(page.getByText("少")).toBeVisible();
  });
});
