import { addDays } from "@/lib/dates";

export const RANGES = [
  { key: "today", label: "Today" },
  { key: "7d", label: "Last 7 days" },
  { key: "30d", label: "Last 30 days" },
  { key: "month", label: "This month" },
] as const;
export type RangeKey = (typeof RANGES)[number]["key"];

/** Local-date range for a preset. `today` is the business's current local date (YYYY-MM-DD). */
export function resolveRange(key: string | undefined, today: string) {
  const k: RangeKey = RANGES.some((r) => r.key === key) ? (key as RangeKey) : "7d";
  const from = k === "today" ? today : k === "7d" ? addDays(today, -6) : k === "30d" ? addDays(today, -29) : `${today.slice(0, 8)}01`;
  return { key: k, label: RANGES.find((r) => r.key === k)!.label, from, to: today };
}
