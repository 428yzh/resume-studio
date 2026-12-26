import { defineConfig } from "vite";
import type { Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";

/** stable 模式：hmr:false 仍会注入 /@vite/client，它的 WS 断线重连会整页刷新，这里把脚本去掉 */
const stripHmrClient: Plugin = {
  name: "stable-strip-hmr-client",
  apply: "serve",
  transformIndexHtml: {
    order: "post",
    handler(html) {
      return html.replace(/<script type="module" src="\/@vite\/client"><\/script>/, "");
    },
  },
};

export default defineConfig(({ mode }) => {
  const stable = mode === "stable";
  return {
    plugins: [
      // PDF 的 worker 里没有 window，react-refresh 运行时一进去就 ReferenceError。
      // 这三个文件只被 worker 引用，不需要 Fast Refresh，跳过插件后 esbuild 照样转 JSX
      react({ exclude: [/pdf\.worker\.ts$/, /web\/components\/(ResumePDF|QuizPDF)\.tsx$/] }),
      tailwindcss(),
      ...(stable ? [stripHmrClient] : []),
    ],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "src"),
        "@core": path.resolve(__dirname, "core"),
        "@web": path.resolve(__dirname, "web"),
      },
    },
    server: {
      port: 5173,
      // 双栈监听（:: 同时接 IPv6 与 IPv4）：localhost 与 127.0.0.1 都能访问。
      // 不能把 localhost 重定向到 127.0.0.1 —— 浏览器 localStorage 按 origin 隔离，
      // 换 origin 会让划词高亮笔记等本地数据「消失」。
      host: "::",
      // stable 模式不跑 HMR：后台放置久了 WS 断线重连会触发整页刷新。
      // 生产构建本来就没有 HMR，不受影响。
      hmr: !stable,
      // 测试 / 构建产物不进 dev watcher：跑 vitest / tsc -b 不该让浏览器整页刷新
      watch: {
        ignored: [
          "**/tests/**",
          "**/e2e/**",
          "**/dist/**",
          "**/test-results/**",
          "**/e2e-report/**",
          "**/*.tsbuildinfo",
        ],
      },
      proxy: {
        // 不要写 localhost：Windows 下先解析到 ::1，后端 uvicorn 只监听 IPv4 127.0.0.1，
        // 待机唤醒后走 ::1 会连接失败（net::ERR_ADDRESS_IN_USE / ERR_NO_BUFFER_SPACE）
        "/api": "http://127.0.0.1:8001",
        "/health": "http://127.0.0.1:8001",
      },
    },
    test: {
      globals: true,
      environment: "jsdom",
      include: ["tests/**/*.test.ts", "tests/**/*.test.tsx", "src/**/*.test.ts", "src/**/*.test.tsx"],
    },
  };
});


