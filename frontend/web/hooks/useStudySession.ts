import { useEffect, useRef, useSyncExternalStore } from "react";
import { sendStudyTime } from "@core/services/studyLog";
import {
  segmentSeconds, STUDY_IDLE_MS, STUDY_TICK_SECONDS,
  type StudyContext,
} from "@core/services/studySession";
import { getStudyFocus, subscribeStudyFocus, type StudyFocus } from "@core/services/studyFocus";

/**
 * 会话式学习计时：进入板块开始，离开 / 切后台 / 关闭前把这一段时长上报。
 * 每 30 秒落一次盘防丢；5 分钟没交互暂停；同一 bucket 由服务端累加合并。
 */
export function useStudySession(route: StudyContext | null, pathname: string) {
  const focus = useSyncExternalStore<StudyFocus | null>(
    subscribeStudyFocus, getStudyFocus, () => null,
  );
  const ctx = focus && focus.path === pathname ? focus : route;
  const key = ctx?.key ?? "";
  const labelRef = useRef(ctx?.label ?? "");
  labelRef.current = ctx?.label ?? "";

  useEffect(() => {
    if (!key) return;

    let start = Date.now();
    let lastActivity = start;

    const send = (keepalive = false) => {
      const now = Date.now();
      const seconds = segmentSeconds({
        now, start, lastActivity,
        visible: document.visibilityState === "visible",
      });
      // 无论发不发都推进：后台 / 挂机的时间段不补发
      start = now;
      if (seconds != null) sendStudyTime(seconds, key, labelRef.current, keepalive);
    };

    const touch = () => {
      const now = Date.now();
      if (now - lastActivity > STUDY_IDLE_MS) start = now; // 挂机回来，空闲那段不算
      lastActivity = now;
    };

    const events = ["pointerdown", "keydown", "wheel", "scroll", "touchstart", "mousemove"] as const;
    events.forEach((e) => window.addEventListener(e, touch, { passive: true }));

    const id = window.setInterval(() => send(), STUDY_TICK_SECONDS * 1000);
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        send(true);
      } else {
        start = Date.now();
        lastActivity = Date.now();
      }
    };
    const onPageHide = () => send(true);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);

    return () => {
      send(true);
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      events.forEach((e) => window.removeEventListener(e, touch));
    };
  }, [key]);
}
