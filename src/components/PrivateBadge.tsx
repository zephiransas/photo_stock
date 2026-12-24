// 非公開の写真・アルバムの印(管理者でログインしているときだけ表示される)
export function PrivateBadge({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-block rounded border border-amber-600 px-1.5 py-px align-middle text-xs leading-tight text-amber-700 dark:border-amber-500 dark:text-amber-400 ${className}`}
    >
      非公開
    </span>
  );
}
