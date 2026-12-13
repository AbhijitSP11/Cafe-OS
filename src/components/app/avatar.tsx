import { cn } from "@/lib/utils";


/** Initials in a neutral circle. */
export function InitialsAvatar({ label, className }: { label: string; className?: string }) {
  const clean = label.replace(/[^\p{L}\p{N} ]/gu, "").trim();
  const initials = (clean.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("") || "?").toUpperCase();
  return (
    <span aria-hidden className={cn("grid size-8 shrink-0 place-items-center rounded-full text-[0.6875rem] font-semibold bg-white/[0.06] text-foreground/75 ring-1 ring-inset ring-white/[0.08]", className)}>
      {initials}
    </span>
  );
}
