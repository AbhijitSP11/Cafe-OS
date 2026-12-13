import { afterAll, describe, expect, it } from "vitest";
import { asService, createBatch, createSlot, createTenant, placeOrder, pool } from "./helpers";

afterAll(() => pool.end());

describe("subscriptions", () => {
  it("every new business starts on a trial of the default plan", async () => {
    const t = await createTenant();
    const { rows } = await pool.query(
      "select plan_code, status, trial_ends_at - current_date as days from public.subscriptions where tenant_id = $1",
      [t],
    );
    expect(rows).toEqual([{ plan_code: "trial", status: "trialing", days: 14 }]);
  });

  it("follows the platform's default plan and trial length", async () => {
    await pool.query("update public.platform_settings set default_plan_code = 'starter', default_trial_days = 7");
    try {
      const t = await createTenant();
      const { rows } = await pool.query("select plan_code, trial_ends_at - current_date as days from public.subscriptions where tenant_id = $1", [t]);
      expect(rows[0]).toEqual({ plan_code: "starter", days: 7 });
    } finally {
      await pool.query("update public.platform_settings set default_plan_code = 'trial', default_trial_days = 14");
    }
  });

  it("rejects an unknown plan and a period that ends before it starts", async () => {
    const t = await createTenant();
    await expect(pool.query("update public.subscriptions set plan_code = 'gold' where tenant_id = $1", [t])).rejects.toThrow(/foreign key/);
    await expect(
      pool.query("update public.subscriptions set current_period_start = current_date, current_period_end = current_date - 1 where tenant_id = $1", [t]),
    ).rejects.toThrow(/check constraint/);
  });
});

describe("platform_usage and platform_health", () => {
  it("counts each business's own activity and only confirmed sales", async () => {
    const t = await createTenant();
    const other = await createTenant();
    const { productId } = await createBatch(t, 10);
    const slotId = await createSlot(t, 10);
    const o1 = await placeOrder({ tenantId: t, phone: "+919800000201", items: [{ product_id: productId, quantity: 1 }], slotId });
    await placeOrder({ tenantId: t, phone: "+919800000202", items: [{ product_id: productId, quantity: 2 }], slotId });
    const sub = await asService(async (c) => (await c.query("select * from public.submit_payment($1, $2, '555566667777', null)", [t, o1.id])).rows[0]);
    await asService((c) => c.query("select * from public.verify_payment($1, $2, 'owner', null)", [t, sub.id]));

    const usage = await asService(async (c) =>
      (await c.query("select * from public.platform_usage(current_date - 1, current_date + 1) where tenant_id = any($1)", [[t, other]])).rows,
    );
    const mine = usage.find((u) => u.tenant_id === t);
    expect(mine).toMatchObject({ orders: "2", confirmed_orders: "1", confirmed_sales_paise: String(o1.total_paise), new_customers: "2" });
    expect(usage.find((u) => u.tenant_id === other)).toMatchObject({ orders: "0", confirmed_sales_paise: "0" });
  });

  it("is service-role only and refuses ranges over a year", async () => {
    const { rows } = await pool.query("select count(*)::int as n from public.platform_usage(current_date - 400, current_date)");
    expect(rows[0].n).toBe(0);
    const priv = await pool.query(
      "select has_function_privilege('authenticated', 'public.platform_health()', 'EXECUTE') as h, has_function_privilege('authenticated', 'public.platform_usage(date,date)', 'EXECUTE') as u",
    );
    expect(priv.rows[0]).toEqual({ h: false, u: false });
  });

  it("reports queue health from the job table", async () => {
    await pool.query("insert into public.background_jobs (job_type, run_at) values ('test.noop', now() - interval '5 minutes')");
    const h = (await asService((c) => c.query("select public.platform_health() as h"))).rows[0].h;
    expect(h.jobs_due).toBeGreaterThanOrEqual(1);
    expect(h.oldest_due_seconds).toBeGreaterThanOrEqual(290);
    expect(Object.keys(h)).toEqual(expect.arrayContaining(["jobs_failed", "stuck_running", "notifications_failed_24h", "inbound_failed_24h"]));
  });
});
