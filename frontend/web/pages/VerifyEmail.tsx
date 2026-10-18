import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAuthStore } from "@core/stores/authStore";
import LoadingDots from "@web/components/LoadingDots";

/** 邮件里的验证链接落点。公开路由：点链接的人可能没登录 */
export default function VerifyEmail() {
  const [params] = useSearchParams();
  const token = params.get("token") || "";
  const verifyEmail = useAuthStore((s) => s.verifyEmail);
  const [state, setState] = useState<"working" | "ok" | "error">("working");
  const [message, setMessage] = useState("");
  // StrictMode 双跑会拿同一个一次性 token 发两次，第二次必然 400
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (!token) {
      setState("error");
      setMessage("链接缺少验证 token");
      return;
    }
    verifyEmail(token)
      .then(() => setState("ok"))
      .catch((e) => {
        setState("error");
        setMessage((e as Error).message);
      });
  }, [token, verifyEmail]);

  return (
    <div className="min-h-screen bg-surface flex items-center justify-center px-6">
      <div className="w-full max-w-sm bg-canvas rounded-xl border border-hairline p-6 text-center space-y-4">
        <h1 className="text-lg font-bold text-ink">邮箱验证</h1>
        {state === "working" && <LoadingDots label="验证中" className="justify-center" />}
        {state === "ok" && (
          <>
            <p className="text-sm text-green">验证成功，邮箱已确认。</p>
            <Link to="/resumes" className="inline-block text-sm text-blue hover:underline">
              返回简历管理
            </Link>
          </>
        )}
        {state === "error" && (
          <>
            <p className="text-sm text-red-600">{message}</p>
            <p className="text-xs text-muted">链接 24 小时内有效，且只能用一次。</p>
            <Link to="/login" className="inline-block text-sm text-blue hover:underline">
              去登录
            </Link>
          </>
        )}
      </div>
    </div>
  );
}
