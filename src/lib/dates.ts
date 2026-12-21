/** YYYY-MM-DD for "today" in the business's own timezone. */
export function todayInTimezone(timeZone: string, now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Offset (ms) of `timeZone` from UTC at the given instant. */
function tzOffsetMs(timeZone: string, at: Date): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  return asUtc - Math.floor(at.getTime() / 1000) * 1000;
}

/** Wall-clock date + time in a timezone → absolute Date. */
export function zonedToUtc(date: string, time: string, timeZone: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  const [hh, mm] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  let ts = guess - tzOffsetMs(timeZone, new Date(guess));
  ts = guess - tzOffsetMs(timeZone, new Date(ts)); // settle across DST edges
  return new Date(ts);
}

export function formatTime(iso: string | Date, timeZone: string) {
  return new Intl.DateTimeFormat("en-IN", { timeZone, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
}

export function formatDateTime(iso: string | Date, timeZone: string) {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone, day: "numeric", month: "short", hour: "numeric", minute: "2-digit",
  }).format(new Date(iso));
}

export function formatDate(date: string) {
  const [y, m, d] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}

export function addDays(date: string, days: number) {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** A slot's start time, with "Tomorrow" or the date when it isn't today in the business's timezone. */
export function formatSlotTime(iso: string | Date, timeZone: string, now = new Date()) {
  const day = todayInTimezone(timeZone, new Date(iso));
  const today = todayInTimezone(timeZone, now);
  if (day === today) return formatTime(iso, timeZone);
  if (day === addDays(today, 1)) return `Tomorrow, ${formatTime(iso, timeZone)}`;
  return formatDateTime(iso, timeZone);
}
