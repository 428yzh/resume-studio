/** 嫩芽标记：描边线条，深色浅色底都能放。品牌锁版的唯一来源（侧栏 / 开屏共用）。 */
export default function SproutMark({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.7"
      strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M16 28V12" />
      <path d="M16 15.5c0-4.7 3.8-8.5 8.5-8.5 0 4.7-3.8 8.5-8.5 8.5Z" />
      <path d="M16 21c0-3.6-2.9-6.5-6.5-6.5 0 3.6 2.9 6.5 6.5 6.5Z" />
    </svg>
  );
}
