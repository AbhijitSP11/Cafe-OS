import Link from "next/link";
import { ArrowUpRight, type LucideIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";


export function StatCard({
  label,
  value,
  unit,
  hint,
  href,
  icon: Icon,
  progress,
}: {
  label: string;
  value: string;
  unit?: string;
  hint?: string;
  href?: string;
  icon: LucideIcon;
  progress?: { committed: number; reserved: number };
}) {
  const body = (
    <Card className={cn("group relative h-full p-5", href && "transition-colors hover:border-white/15")}>
      <div className="flex items-start justify-between gap-3">
        <span className="grid size-9 place-items-center rounded-lg bg-white/[0.04] text-muted-foreground ring-1 ring-inset ring-white/[0.08]">
          <Icon className="size-[1.125rem]" aria-hidden />
        </span>
        {href ? <ArrowUpRight className="size-4 text-muted-foreground/50 transition-colors group-hover:text-foreground" aria-hidden /> : null}
      </div>
      <p className="mt-5 text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 flex items-baseline gap-1.5">
        <span className="text-[1.75rem] font-semibold tracking-[-0.025em] tabular-nums">{value}</span>
        {unit ? <span className="text-sm font-medium tabular-nums text-muted-foreground">{unit}</span> : null}
      </p>
      {progress ? (
        <div className="mt-3 flex h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
          <div className="bg-brand" style={{ width: `${progress.committed * 100}%` }} />
          <div className="bg-brand/35" style={{ width: `${progress.reserved * 100}%` }} />
        </div>
      ) : null}
      {hint ? <p className="mt-2 text-xs text-muted-foreground">{hint}</p> : null}
    </Card>
  );
  return href ? <Link href={href} className="block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{body}</Link> : body;
}
