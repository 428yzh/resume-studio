import { useEffect, useRef } from "react";
import { driver } from "driver.js";
import "driver.js/dist/driver.css";
import { TOURS, markTourSeen, tourSeen, type TourId } from "@core/services/onboarding";
import { useAuthStore } from "@core/stores/authStore";

/**
 * 一次性导览：when 为真且该导览没看过时弹一次。走完 / 跳过 / Esc / 切页都算「看过」（都走 driver.js 的 onDestroyed）。
 * 定位不靠文案、不靠 DOM 层级，只认 data-tour 锚点（见 core/services/onboarding.ts 的步骤定义）。
 */
export default function AppTour({ tourId, when = true }: { tourId: TourId; when?: boolean }) {
  const driverRef = useRef<ReturnType<typeof driver> | null>(null);
  const userId = useAuthStore((s) => s.user?.id);

  useEffect(() => {
    if (!when || !userId || tourSeen(tourId, userId)) return;

    const timer = window.setTimeout(() => {
      if (tourSeen(tourId, userId)) return;
      const steps = TOURS[tourId]
        // 锚点还没渲染出来（页面 loading 等）就跳过该步，宁缺勿指错
        .filter((s) => !s.anchor || document.querySelector(`[data-tour="${s.anchor}"]`))
        .map((s) => ({
          element: s.anchor ? `[data-tour="${s.anchor}"]` : undefined,
          popover: { title: s.title, description: s.body, side: s.side, align: s.align },
        }));
      if (steps.length === 0) return; // 锚点一个都没渲染出来就别弹
      driverRef.current = driver({
        showProgress: true,
        progressText: "{{current}} / {{total}}",
        nextBtnText: "下一步",
        prevBtnText: "上一步",
        doneBtnText: "开始使用",
        stagePadding: 6,
        stageRadius: 8,
        smoothScroll: true,
        popoverClass: "tour-popover",
        steps,
        onDestroyed: () => markTourSeen(tourId, userId),
      });
      driverRef.current.drive();
    }, 400); // 卡片入场动画（translate/opacity）跑一半时定位会飘，稍等一下

    // 导览进行中被切走（组件卸载 / when 翻假）也要销毁：driver 的 overlay 和全局监听只有 destroy 会清
    return () => {
      window.clearTimeout(timer);
      driverRef.current?.destroy();
      driverRef.current = null;
    };
  }, [tourId, when, userId]);

  return null;
}
