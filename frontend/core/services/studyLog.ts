import { api } from "@core/api/client";

export interface StudyDayStat {
  day: string;
  seconds: number;
}

export interface StudyBucketItem {
  key: string;
  label: string;
  seconds: number;
}

export interface StudyDay {
  day: string;
  seconds: number;
  buckets: StudyBucketItem[];
}

/** 本地日期（日历按用户本地时区分桶；服务端不猜时区） */
export function todayLocal(d: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * 上报一段学习时长。bucket 直接当 hashmap 的 key，服务端按
 * (用户, 日期, bucket_key) 累加。keepalive = 页面正在关闭时的最后一段。
 */
export function sendStudyTime(
  seconds: number,
  bucketKey: string,
  label: string,
  keepalive = false,
): void {
  const body = JSON.stringify({ day: todayLocal(), bucket_key: bucketKey, label, seconds });
  if (keepalive) {
    void fetch("/api/study/time", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true,
    }).catch(() => {});
    return;
  }
  void api.post("/api/study/time", JSON.parse(body)).catch(() => {});
}

export function fetchStudyCalendar(days = 365): Promise<{ days: StudyDayStat[] }> {
  return api.get(`/api/study/calendar?days=${days}`);
}

export function fetchStudyDay(day: string): Promise<StudyDay> {
  return api.get(`/api/study/day?date=${encodeURIComponent(day)}`);
}
