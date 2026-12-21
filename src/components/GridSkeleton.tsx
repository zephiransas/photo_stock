export function GridSkeleton() {
  return (
    <div className="flex flex-wrap gap-1 [--row-h:110px] sm:[--row-h:220px]" aria-busy>
      {Array.from({ length: 12 }, (_, i) => (
        <div
          key={i}
          className="h-(--row-h) animate-pulse bg-neutral-200 dark:bg-neutral-800"
          style={{ flexGrow: 1, flexBasis: `calc(${[1.5, 0.67, 1.33, 1][i % 4]} * var(--row-h))` }}
        />
      ))}
    </div>
  );
}
