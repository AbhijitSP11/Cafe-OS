/** Statuses that count towards a customer's spend: payment approved or later, not cancelled. */
export const VALUE_STATUSES = ["confirmed", "preparing", "ready", "dispatched", "completed"];

export function summarizeOrders(orders: { status: string; total_paise: number; created_at: string }[]) {
  return {
    count: orders.length,
    valuePaise: orders.filter((o) => VALUE_STATUSES.includes(o.status)).reduce((s, o) => s + o.total_paise, 0),
    lastOrderAt: orders.reduce<string | null>((max, o) => (!max || o.created_at > max ? o.created_at : max), null),
  };
}
