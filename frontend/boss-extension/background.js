// Background Service Worker
// 桥接 content script 与 localhost:8001 后端，绕过 CORS
//
// 扩展拿不到 HttpOnly 登录 Cookie，改带共享密钥头。值须与后端 .env 的
// EXTENSION_TOKEN 一致；后端为空串时这两个端点对扩展关闭（401）。

const EXTENSION_TOKEN = ""; // ← 填后端 EXTENSION_TOKEN 的值

const AUTH_HEADERS = EXTENSION_TOKEN ? { "X-Extension-Token": EXTENSION_TOKEN } : {};

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.type === "ANALYZE_JD") {
    fetch("http://localhost:8001/api/jd/from-boss", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...AUTH_HEADERS },
      body: JSON.stringify({
        job_url: request.jobUrl,
        jd_text: request.jdText,
        company: request.company,
        position: request.position,
      }),
    })
      .then((r) => r.json())
      .then((data) => sendResponse({ success: true, data }))
      .catch((err) => sendResponse({ success: false, error: err.message }));
    return true; // keep channel open for async response
  }

  if (request.type === "CHECK_ANALYSIS") {
    const url = encodeURIComponent(request.jobUrl);
    fetch(`http://localhost:8001/api/jd/by-url/summary?url=${url}`, { headers: AUTH_HEADERS })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => sendResponse({ exists: !!data, summary: data }))
      .catch(() => sendResponse({ exists: false }));
    return true;
  }
});
