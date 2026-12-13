import { cn } from "@/lib/utils";

const TINTS = [
  "bg-amber-400/12 text-amber-200",
  "bg-emerald-400/12 text-emerald-200",
  "bg-sky-400/12 text-sky-200",
  "bg-violet-400/12 text-violet-200",
  "bg-rose-400/12 text-rose-200",
];

/** Initials in a tinted circle; the tint is stable for a given label. */
export function InitialsAvatar({ label, className }: { label: string; className?: string }) {
  const clean = label.replace(/[^\p{L}\p{N} ]/gu, "").trim();
  const initials = (clean.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("") || "?").toUpperCase();
  let hash = 0;
  for (const ch of label) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
  return (
    <span aria-hidden className={cn("grid size-8 shrink-0 place-items-center rounded-full text-[0.6875rem] font-semibold ring-1 ring-inset ring-white/10", TINTS[Math.abs(hash) % TINTS.length], className)}>
      {initials}
    </span>
  );
}
