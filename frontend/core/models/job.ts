export interface Job {
  id: number;
  title: string;
  company: string;
  city: string;
  salary: string;
  experience: string;
  education: string;
  jd: string;
  url: string;
  posted_at: string | null; // 发布日期 YYYY-MM-DD；null = 日期未知（不代表过期）
  created_at: string;
}

/** POST /api/jobs/refresh 的信封：HTTP 恒 200，失败语义在 status */
export interface JobRefreshResult {
  status: "ok" | "empty" | "error";
  message: string;
  jobs: Job[];
}
