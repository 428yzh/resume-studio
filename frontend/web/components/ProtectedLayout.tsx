import { Suspense, useEffect } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuthStore } from "@core/stores/authStore";
import Layout from "@web/components/Layout";
import LoadingDots from "@web/components/LoadingDots";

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

  if (!user) {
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
