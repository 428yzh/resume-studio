import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { AUTH_UNAUTHORIZED_EVENT } from "@core/api/client";
import { useAuthStore } from "@core/stores/authStore";
import "./index.css";

// 任何业务请求 401 → 清登录态并整页跳登录（内存 store 一并重置）。
// 用整页跳转而不是导航：SSE/裸 fetch 的调用点不必各自处理会话失效。
window.addEventListener(AUTH_UNAUTHORIZED_EVENT, () => {
  useAuthStore.getState().clear();
  if (window.location.pathname !== "/login") {
    window.location.assign("/login");
  }
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
);
