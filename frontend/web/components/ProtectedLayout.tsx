import { Suspense, useEffect } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuthStore } from "@core/stores/authStore";
import Layout from "@web/components/Layout";
import LoadingDots from "@web/components/LoadingDots";

/** 未登录也能进的展示页：真实页面 + 示例数据（见 core/demo/demoContent.ts）。
 *  「使用功能」的入口由各页面弹登录提示；其余路由仍然直接跳 /login。 */
const GUEST_PATHS = new Set(["/", "/resumes", "/jd", "/skills", "/quiz"]);
/** 带子路径的开放区（房间详情 /feynman/:id 也要能看示例） */
const GUEST_PREFIXES = ["/feynman"];

const isGuestPath = (p: string) =>
  GUEST_PATHS.has(p) || GUEST_PREFIXES.some((x) => p === x || p.startsWith(`${x}/`));

/** 登录后才渲染业务页面；未登录带上原路径跳 /login。 */
export default function ProtectedLayout() {
  const { user, initialized, fetchMe } = useAuthStore();
  const location = useLocation();

  useEffect(() => {
    fetchMe();
  }, [fetchMe]);

  if (!initialized) {
    return (
      <div className="min-h-screen bg-surface flex items-center justify-center">
        <LoadingDots label="检查登录状态..." />
      </div>
    );
  }

  if (!user && !isGuestPath(location.pathname)) {
    return (
      <Navigate
        to="/login"
        state={{ from: location.pathname + location.search }}
        replace
      />
    );
  }

  return (
    <Layout>
      <Suspense
        fallback={
          <div className="flex justify-center py-12">
            <LoadingDots />
          </div>
        }
      >
        <Outlet />
      </Suspense>
    </Layout>
  );
}
