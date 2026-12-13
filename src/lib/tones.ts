/**
 * Soft icon tints. Light: pale chip with a mid-tone icon. Dark: translucent chip with a lighter icon.
 * Full class strings so Tailwind can see them.
 */
export const TONE_CHIP = {
  indigo: "bg-indigo-50 text-indigo-600 ring-indigo-600/10 dark:bg-indigo-400/10 dark:text-indigo-300 dark:ring-indigo-400/20",
  emerald: "bg-emerald-50 text-emerald-600 ring-emerald-600/10 dark:bg-emerald-400/10 dark:text-emerald-300 dark:ring-emerald-400/20",
  amber: "bg-amber-50 text-amber-600 ring-amber-600/10 dark:bg-amber-400/10 dark:text-amber-300 dark:ring-amber-400/20",
  sky: "bg-sky-50 text-sky-600 ring-sky-600/10 dark:bg-sky-400/10 dark:text-sky-300 dark:ring-sky-400/20",
  violet: "bg-violet-50 text-violet-600 ring-violet-600/10 dark:bg-violet-400/10 dark:text-violet-300 dark:ring-violet-400/20",
  rose: "bg-rose-50 text-rose-600 ring-rose-600/10 dark:bg-rose-400/10 dark:text-rose-300 dark:ring-rose-400/20",
  teal: "bg-teal-50 text-teal-600 ring-teal-600/10 dark:bg-teal-400/10 dark:text-teal-300 dark:ring-teal-400/20",
  slate: "bg-slate-100 text-slate-600 ring-slate-600/10 dark:bg-slate-400/10 dark:text-slate-300 dark:ring-slate-400/20",
} as const;

export const TONE_TEXT = {
  indigo: "text-indigo-500 dark:text-indigo-400",
  emerald: "text-emerald-600 dark:text-emerald-400",
  amber: "text-amber-500 dark:text-amber-400",
  sky: "text-sky-500 dark:text-sky-400",
  violet: "text-violet-500 dark:text-violet-400",
  rose: "text-rose-500 dark:text-rose-400",
  teal: "text-teal-600 dark:text-teal-400",
  slate: "text-slate-500 dark:text-slate-400",
} as const;

export type Tone = keyof typeof TONE_CHIP;
