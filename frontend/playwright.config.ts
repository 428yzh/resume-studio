import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  retries: 1,
  workers: 1,
  reporter: [["list"], ["html", { outputFolder: "e2e-report" }]],
  use: {
    baseURL: "http://localhost:5173",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  webServer: [
    {
      command: "cd ../backend && python -m uvicorn app.main:app --host 0.0.0.0 --port 8001",
      port: 8001,
      cwd: "../backend",
      // 独立的 e2e 库：E2E 账号是库里第一个用户，会接管所有 user_id IS NULL 的存量行。
      // 连开发库跑会把开发数据全划给 E2E 账号；端口被占时直接失败，不要复用开发后端。
      env: {
        DATABASE_URL: "sqlite+aiosqlite:///./e2e.db",
        INVITE_CODES: "e2e-invite",
      },
      reuseExistingServer: false,
    },
    {
      command: "npx vite --port 5173",
      port: 5173,
      cwd: ".",
      reuseExistingServer: true,
    },
  ],
});
