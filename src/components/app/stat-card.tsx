import Link from "next/link";
import { ArrowUpRight, type LucideIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";

const TONES = {
  amber: "bg-amber-400/10 text-amber-300 ring-amber-400/20",
  violet: "bg-violet-400/10 text-violet-300 ring-violet-400/20",
  emerald: "bg-emerald-400/10 text-emerald-300 ring-emerald-400/20",
  sky: "bg-sky-400/10 text-sky-300 ring-sky-400/20",
} as const;

export function StatCard({
  label,
  value,
  unit,
  hint,
  href,
  icon: Icon,
  tone,
  progress,
}: {
  label: string;
  value: string;
  unit?: string;
  hint?: string;
  href?: string;
  icon: LucideIcon;
  tone: keyof typeof TONES;
  progress?: { committed: number; reserved: number };
}) {
  const body = (
    <Card className={cn("group relative h-full p-5", href && "transition-colors hover:border-white/15")}>
      <div className="flex items-start justify-between gap-3">
        <span className={cn("grid size-9 place-items-center rounded-xl ring-1 ring-inset", TONES[tone])}>
          <Icon className="size-[1.125rem]" aria-hidden />
        </span>
        {href ? <ArrowUpRight className="size-4 text-muted-foreground/50 transition-colors group-hover:text-foreground" aria-hidden /> : null}
      </div>
      <p className="mt-5 text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 flex items-baseline gap-1.5">
        <span className="text-3xl font-semibold tracking-[-0.03em] tabular-nums">{value}</span>
        {unit ? <span className="text-sm font-medium tabular-nums text-muted-foreground">{unit}</span> : null}
      </p>
      {progress ? (
        <div className="mt-3 flex h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
          <div className="bg-primary" style={{ width: `${progress.committed * 100}%` }} />
          <div className="bg-amber-300/60" style={{ width: `${progress.reserved * 100}%` }} />
        </div>
      ) : null}
      {hint ? <p className="mt-2 text-xs text-muted-foreground">{hint}</p> : null}
    </Card>
  );
  return href ? <Link href={href} className="block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{body}</Link> : body;
}
