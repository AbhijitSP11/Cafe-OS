import Link from "next/link";
import { ArrowUpRight, type LucideIcon } from "lucide-react";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { TONE_CHIP, type Tone } from "@/lib/tones";

export function StatCard({
  label,
  value,
  unit,
  hint,
  href,
  icon: Icon,
  tone = "slate",
  progress,
}: {
  label: string;
  value: string;
  unit?: string;
  hint?: string;
  href?: string;
  icon: LucideIcon;
  tone?: Tone;
  progress?: { committed: number; reserved: number };
}) {
  const body = (
    <Card className={cn("group relative h-full p-4 transition-[border-color,box-shadow,transform] duration-200 ease-out", href && "hover:-translate-y-0.5 hover:border-tint/15 hover:shadow-md motion-reduce:hover:translate-y-0", "sm:p-5")}>
      <div className="flex items-start justify-between gap-3">
        <span className={cn("grid size-9 place-items-center rounded-lg ring-1 ring-inset transition-transform duration-200 group-hover:scale-105 motion-reduce:group-hover:scale-100", TONE_CHIP[tone])}>
          <Icon className="size-[1.125rem]" aria-hidden />
        </span>
        {href ? <ArrowUpRight className="size-4 text-muted-foreground/50 transition-[color,transform] duration-200 group-hover:-translate-y-0.5 group-hover:translate-x-0.5 group-hover:text-foreground" aria-hidden /> : null}
      </div>
      <p className="mt-4 text-[0.8125rem] leading-snug text-muted-foreground sm:mt-5 sm:text-sm">{label}</p>
      <p className="mt-1 flex flex-wrap items-baseline gap-x-1.5">
        <span className="text-2xl font-semibold sm:text-[1.75rem] tracking-[-0.025em] tabular-nums">{value}</span>
        {unit ? <span className="text-sm font-medium tabular-nums text-muted-foreground">{unit}</span> : null}
      </p>
      {progress ? (
        <div className="mt-3 flex h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
          <div className="bg-brand transition-[width] duration-700 ease-out" style={{ width: `${progress.committed * 100}%` }} />
          <div className="bg-brand/35 transition-[width] duration-700 ease-out" style={{ width: `${progress.reserved * 100}%` }} />
        </div>
      ) : null}
      {hint ? <p className="mt-2 text-xs leading-snug text-muted-foreground">{hint}</p> : null}
    </Card>
  );
  return href ? <Link href={href} className="block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{body}</Link> : body;
}
