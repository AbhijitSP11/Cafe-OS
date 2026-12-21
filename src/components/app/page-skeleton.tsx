/** Shown instantly while the next page loads, so navigation never looks stuck. */
export function PageSkeleton() {
  return (
    <div className="animate-pulse motion-reduce:animate-none" role="status" aria-busy="true">
      <span className="sr-only">Loading…</span>
      <div className="mb-6 flex flex-col gap-3 sm:mb-8">
        <div className="h-7 w-48 rounded-lg bg-tint/[0.07]" />
        <div className="h-4 w-80 max-w-full rounded-md bg-tint/[0.05]" />
      </div>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <div key={i} className="h-32 rounded-2xl border border-border bg-card" />
        ))}
      </div>
      <div className="mt-4 h-72 rounded-2xl border border-border bg-card" />
    </div>
  );
}
