export function CapacityBar({ total, reserved, committed }: { total: number; reserved: number; committed: number }) {
  const pct = (n: number) => (total > 0 ? Math.min(100, (n / total) * 100) : 0);
  const available = Math.max(0, total - reserved - committed);
  return (
    <div className="flex min-w-40 flex-col gap-1">
      <div className="flex h-2 overflow-hidden rounded-full bg-muted" role="img" aria-label={`${committed} confirmed, ${reserved} reserved, ${available} available of ${total}`}>
        <div className="bg-primary" style={{ width: `${pct(committed)}%` }} />
        <div className="bg-amber-400/70" style={{ width: `${pct(reserved)}%` }} />
      </div>
      <p className="text-xs tabular-nums text-muted-foreground">
        <span className="text-foreground">{available}</span> left · {reserved} held · {committed} confirmed
      </p>
    </div>
  );
}
