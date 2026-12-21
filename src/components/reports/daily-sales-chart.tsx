import { formatPaise } from "@/lib/money";

type Day = { date: string; orders: number; confirmed: number; sales_paise: number };

function niceMax(v: number) {
  if (v <= 0) return 100_00;
  const rupees = v / 100;
  const pow = 10 ** Math.floor(Math.log10(rupees));
  const step = [1, 2, 2.5, 5, 10].find((m) => m * pow >= rupees)! * pow;
  return step * 100;
}
const shortDay = (d: string) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
const compact = (paise: number) => {
  const r = paise / 100;
  return r >= 1000 ? `₹${(r / 1000).toLocaleString("en-IN", { maximumFractionDigits: 1 })}K` : `₹${r.toLocaleString("en-IN")}`;
};

/**
 * Confirmed sales per day: one series, columns from a shared baseline,
 * recessive gridlines, a hover tooltip per column, and a table view.
 */
export function DailySalesChart({ days }: { days: Day[] }) {
  const max = niceMax(Math.max(...days.map((d) => d.sales_paise), 0));
  const ticks = [0, max / 2, max];
  const labelEvery = Math.ceil(days.length / 8);
  // Phones fit about four date labels under the axis.
  const labelEveryNarrow = Math.ceil(days.length / 4);
  const best = days.reduce((a, d) => (d.sales_paise > a.sales_paise ? d : a), days[0]);

  return (
    <figure className="flex flex-col gap-3">
      <div className="relative flex h-56 gap-3">
        <div className="flex w-12 flex-col justify-between pb-6 text-right text-[0.6875rem] tabular-nums text-muted-foreground" aria-hidden>
          {[...ticks].reverse().map((t) => <span key={t} className="-translate-y-1/2 first:translate-y-0 last:translate-y-0">{compact(t)}</span>)}
        </div>
        <div className="relative flex-1">
          <div className="absolute inset-x-0 top-0 bottom-6 flex flex-col justify-between" aria-hidden>
            {ticks.map((t) => <div key={t} className="h-px bg-border" />)}
          </div>
          <ol className="absolute inset-x-0 top-0 bottom-6 flex items-end gap-0.5" aria-label="Confirmed sales per day">
            {days.map((d) => {
              const h = max ? (d.sales_paise / max) * 100 : 0;
              return (
                <li key={d.date} className="group relative flex h-full flex-1 items-end justify-center" tabIndex={0} aria-label={`${shortDay(d.date)}: ${formatPaise(d.sales_paise)} from ${d.confirmed} confirmed orders`}>
                  <div className="absolute inset-0 rounded-md transition-colors group-hover:bg-tint/[0.04] group-focus-visible:bg-tint/[0.06]" />
                  <div className="relative w-full max-w-6 rounded-t bg-brand transition-opacity group-hover:opacity-85" style={{ height: `${Math.max(h, d.sales_paise ? 1.5 : 0)}%` }} />
                  {d.date === best?.date && d.sales_paise > 0 ? (
                    <span className="absolute -translate-y-5 text-[0.6875rem] font-medium tabular-nums text-foreground" style={{ bottom: `${h}%` }}>{compact(d.sales_paise)}</span>
                  ) : null}
                  <div role="tooltip" className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-2 hidden w-max -translate-x-1/2 rounded-lg border border-border bg-card px-3 py-2 text-xs shadow-md group-hover:block group-focus-visible:block">
                    <p className="font-medium">{shortDay(d.date)}</p>
                    <p className="tabular-nums">{formatPaise(d.sales_paise)} confirmed sales</p>
                    <p className="tabular-nums text-muted-foreground">{d.confirmed} confirmed of {d.orders} orders</p>
                  </div>
                </li>
              );
            })}
          </ol>
          <div className="absolute inset-x-0 bottom-0 flex gap-0.5 text-[0.6875rem] text-muted-foreground" aria-hidden>
            {days.map((d, i) => <span key={d.date} className={`flex-1 truncate text-center ${i % labelEveryNarrow === 0 ? "" : "max-sm:invisible"} ${i % labelEvery === 0 ? "" : "sm:invisible"}`}>{i % labelEvery === 0 || i % labelEveryNarrow === 0 ? shortDay(d.date) : ""}</span>)}
          </div>
        </div>
      </div>
      <details className="text-sm">
        <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">Show as table</summary>
        <table className="mt-2 w-full text-sm">
          <thead className="text-left text-muted-foreground"><tr><th className="py-1 font-medium">Day</th><th className="font-medium">Orders</th><th className="font-medium">Confirmed</th><th className="text-right font-medium">Confirmed sales</th></tr></thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.date} className="border-t border-border"><td className="py-1">{shortDay(d.date)}</td><td className="tabular-nums">{d.orders}</td><td className="tabular-nums">{d.confirmed}</td><td className="text-right tabular-nums">{formatPaise(d.sales_paise)}</td></tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
