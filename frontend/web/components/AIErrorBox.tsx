interface AIErrorBoxProps {
  message?: string;
  onRetry?: () => void;
  retryLabel?: string;
  /** 重试请求进行中：按钮置灰，避免连点重复发起（分析 / 出题都会落库） */
  loading?: boolean;
}

/** AI 服务降级错误提示，带「重新生成」按钮 */
export default function AIErrorBox({
  message = "AI 服务暂不可用，请稍后再试",
  onRetry,
  retryLabel = "重新生成",
  loading = false,
}: AIErrorBoxProps) {
  return (
    <div className="bg-red-light/30 rounded-lg border border-red/20 px-4 py-3">
      <p className="text-sm text-red mb-2">{message}</p>
      {onRetry && (
        <button
          onClick={onRetry}
          disabled={loading}
          className="text-xs bg-blue text-white rounded-md px-3 py-1.5 font-medium hover:bg-blue/90 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {loading ? "处理中…" : retryLabel}
        </button>
      )}
    </div>
  );
}
