import { test as base, expect, type APIRequestContext, type Cookie } from "@playwright/test";

/** 与 playwright.config.ts 里后端 webServer 的 INVITE_CODES 一致 */
const INVITE_CODE = "e2e-invite";
const EMAIL = "e2e@example.com";
const PASSWORD = "e2e-password-123";

export interface E2EUser {
  id: number;
  email: string;
}

// 整个测试进程只登录一次：每个 test 都是新 context，但复用同一个会话 Cookie。
// 不能每个 test 都 login —— 登录限流 10 次/分钟，12+ 个用例会撞 429。
let session: { user: E2EUser; cookies: Cookie[] } | null = null;

async function signIn(request: APIRequestContext) {
  const reg = await request.post("/api/auth/register", {
    data: { email: EMAIL, password: PASSWORD, invite_code: INVITE_CODE },
  });
  let user: E2EUser;
  if (reg.status() === 201) {
    user = await reg.json();
  } else {
    const login = await request.post("/api/auth/login", {
      data: { email: EMAIL, password: PASSWORD },
    });
    expect(login.status(), "E2E 账号登录失败（e2e.db 里的密码和 fixture 不一致？）").toBe(200);
    user = await login.json();
  }
  const { cookies } = await request.storageState();
  return { user, cookies };
}

/** 所有需要登录的 spec 从这里导入 test/expect；fixture 会自动注册/登录并种好 Cookie */
export const test = base.extend<{ authUser: E2EUser }>({
  authUser: [
    async ({ context }, use) => {
      if (!session) session = await signIn(context.request);
      await context.addCookies(session.cookies);
      await use(session.user);
    },
    { auto: true },
  ],
});

export { expect };
