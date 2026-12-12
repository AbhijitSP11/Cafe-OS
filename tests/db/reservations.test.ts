import { afterAll, describe, expect, it } from "vitest";
import { asService, batchCounts, createBatch, createTenant, holdKey, pool, reserve } from "./helpers";

afterAll(() => pool.end());

const expireNow = (key: string) =>
  pool.query("update public.inventory_reservations set expires_at = now() - interval '1 second' where hold_key = $1", [key]);

describe("atomic reservations", () => {
  it("only one of many simultaneous customers gets the last unit", async () => {
    const t = await createTenant();
    const { batchId } = await createBatch(t, 1);
    const results = await Promise.allSettled(
      Array.from({ length: 25 }, () => reserve(t, holdKey(), [{ batch_id: batchId, quantity: 1 }])),
    );
    const ok = results.filter((r) => r.status === "fulfilled");
    const failed = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(ok).toHaveLength(1);
    expect(failed.every((f) => /insufficient_capacity/.test(String(f.reason)))).toBe(true);
    expect(await batchCounts(batchId)).toMatchObject({ reserved_qty: 1, committed_qty: 0 });
  });

  it("never oversells a larger batch under concurrency", async () => {
    const t = await createTenant();
    const { batchId } = await createBatch(t, 10);
    const results = await Promise.allSettled(
      Array.from({ length: 30 }, () => reserve(t, holdKey(), [{ batch_id: batchId, quantity: 1 }])),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(10);
    expect((await batchCounts(batchId)).reserved_qty).toBe(10);
  });

  it("multi-item carts are all-or-nothing", async () => {
    const t = await createTenant();
    const a = await createBatch(t, 5);
    const b = await createBatch(t, 1);
    await expect(
      reserve(t, holdKey(), [
        { batch_id: a.batchId, quantity: 2 },
        { batch_id: b.batchId, quantity: 2 },
      ]),
    ).rejects.toThrow(/insufficient_capacity/);
    expect((await batchCounts(a.batchId)).reserved_qty).toBe(0);
    expect((await batchCounts(b.batchId)).reserved_qty).toBe(0);
  });

  it("a repeated request with the same hold key does not reserve twice", async () => {
    const t = await createTenant();
    const { batchId } = await createBatch(t, 5);
    const key = holdKey();
    const [r1, r2] = await Promise.all([
      reserve(t, key, [{ batch_id: batchId, quantity: 2 }]),
      reserve(t, key, [{ batch_id: batchId, quantity: 2 }]),
    ]);
    expect(r1.rows[0].id).toBe(r2.rows[0].id);
    expect((await batchCounts(batchId)).reserved_qty).toBe(2);
  });

  it("rejects batches past cut-off, paused batches, and inactive products", async () => {
    const t = await createTenant();
    const past = await createBatch(t, 5, { cutoffAt: new Date(Date.now() - 60_000).toISOString() });
    const paused = await createBatch(t, 5, { batchStatus: "paused" });
    const draft = await createBatch(t, 5, { productStatus: "draft" });
    for (const b of [past, paused, draft]) {
      await expect(reserve(t, holdKey(), [{ batch_id: b.batchId, quantity: 1 }])).rejects.toThrow(/batch_unavailable/);
    }
  });

  it("cannot reserve another tenant's batch", async () => {
    const t1 = await createTenant();
    const t2 = await createTenant();
    const { batchId } = await createBatch(t2, 5);
    await expect(reserve(t1, holdKey(), [{ batch_id: batchId, quantity: 1 }])).rejects.toThrow(/batch_unavailable/);
    expect((await batchCounts(batchId)).reserved_qty).toBe(0);
  });

  it("does not accept orders for a tenant that is still onboarding", async () => {
    const t = await createTenant({ status: "onboarding" });
    const { batchId } = await createBatch(t, 5);
    await expect(reserve(t, holdKey(), [{ batch_id: batchId, quantity: 1 }])).rejects.toThrow(/not accepting orders/);
  });
});

describe("expiry, confirmation and release", () => {
  it("expiry releases capacity exactly once", async () => {
    const t = await createTenant();
    const { batchId } = await createBatch(t, 3);
    const key = holdKey();
    await reserve(t, key, [{ batch_id: batchId, quantity: 2 }]);
    await expireNow(key);
    const run = () => asService((c) => c.query("select public.expire_reservations($1, $2) n", [t, key]));
    const [a, b] = await Promise.all([run(), run()]);
    expect(a.rows[0].n + b.rows[0].n).toBe(1);
    expect((await run()).rows[0].n).toBe(0);
    expect((await batchCounts(batchId)).reserved_qty).toBe(0);
  });

  it("expiry does not touch holds that are not yet due", async () => {
    const t = await createTenant();
    const { batchId } = await createBatch(t, 3);
    const key = holdKey();
    await reserve(t, key, [{ batch_id: batchId, quantity: 1 }]);
    const r = await asService((c) => c.query("select public.expire_reservations($1, $2) n", [t, key]));
    expect(r.rows[0].n).toBe(0);
    expect((await batchCounts(batchId)).reserved_qty).toBe(1);
  });

  it("the sweeper expires due holds whose job was lost", async () => {
    const t = await createTenant();
    const { batchId } = await createBatch(t, 3);
    const key = holdKey();
    await reserve(t, key, [{ batch_id: batchId, quantity: 3 }]);
    await expireNow(key);
    await asService((c) => c.query("select public.expire_due_reservations()"));
    expect((await batchCounts(batchId)).reserved_qty).toBe(0);
  });

  it("confirmation moves units from reserved to committed without double counting", async () => {
    const t = await createTenant();
    const { batchId } = await createBatch(t, 5);
    const key = holdKey();
    await reserve(t, key, [{ batch_id: batchId, quantity: 2 }]);
    await asService((c) => c.query("select public.mark_reservations_payment_submitted($1, $2)", [t, key]));
    await asService((c) => c.query("select * from public.confirm_reservations($1, $2)", [t, key]));
    expect(await batchCounts(batchId)).toMatchObject({ reserved_qty: 0, committed_qty: 2 });
    // idempotent
    await asService((c) => c.query("select * from public.confirm_reservations($1, $2)", [t, key]));
    expect(await batchCounts(batchId)).toMatchObject({ reserved_qty: 0, committed_qty: 2 });
  });

  it("an expired hold is confirmed only after capacity is revalidated", async () => {
    const t = await createTenant();
    const { batchId } = await createBatch(t, 2);
    const key = holdKey();
    await reserve(t, key, [{ batch_id: batchId, quantity: 2 }]);
    await expireNow(key);
    await asService((c) => c.query("select public.expire_reservations($1, $2)", [t, key]));
    // Capacity is still free: confirmation re-takes it.
    await asService((c) => c.query("select * from public.confirm_reservations($1, $2)", [t, key]));
    expect(await batchCounts(batchId)).toMatchObject({ reserved_qty: 0, committed_qty: 2 });
  });

  it("an expired hold is NOT silently confirmed when its units were sold to someone else", async () => {
    const t = await createTenant();
    const { batchId } = await createBatch(t, 1);
    const late = holdKey();
    await reserve(t, late, [{ batch_id: batchId, quantity: 1 }]);
    await expireNow(late);
    await asService((c) => c.query("select public.expire_reservations($1, $2)", [t, late]));
    await reserve(t, holdKey(), [{ batch_id: batchId, quantity: 1 }]);
    await expect(
      asService((c) => c.query("select * from public.confirm_reservations($1, $2)", [t, late])),
    ).rejects.toThrow(/capacity_unavailable/);
    expect(await batchCounts(batchId)).toMatchObject({ reserved_qty: 1, committed_qty: 0 });
  });

  it("a due-but-unswept hold is revalidated rather than trusted", async () => {
    const t = await createTenant();
    const { batchId } = await createBatch(t, 1);
    const key = holdKey();
    await reserve(t, key, [{ batch_id: batchId, quantity: 1 }]);
    await expireNow(key);
    await asService((c) => c.query("select * from public.confirm_reservations($1, $2)", [t, key]));
    expect(await batchCounts(batchId)).toMatchObject({ reserved_qty: 0, committed_qty: 1 });
  });

  it("payment submission is refused for an expired hold", async () => {
    const t = await createTenant();
    const { batchId } = await createBatch(t, 1);
    const key = holdKey();
    await reserve(t, key, [{ batch_id: batchId, quantity: 1 }]);
    await expireNow(key);
    await expect(
      asService((c) => c.query("select public.mark_reservations_payment_submitted($1, $2)", [t, key])),
    ).rejects.toThrow(/hold_not_active/);
  });

  it("release returns reserved units, cancelling a confirmed hold returns committed units", async () => {
    const t = await createTenant();
    const { batchId } = await createBatch(t, 4);
    const k1 = holdKey();
    const k2 = holdKey();
    await reserve(t, k1, [{ batch_id: batchId, quantity: 1 }]);
    await reserve(t, k2, [{ batch_id: batchId, quantity: 2 }]);
    await asService((c) => c.query("select * from public.confirm_reservations($1, $2)", [t, k2]));
    await asService((c) => c.query("select public.release_reservations($1, $2, 'customer_cancelled')", [t, k1]));
    await asService((c) => c.query("select public.release_reservations($1, $2, 'owner_cancelled')", [t, k2]));
    await asService((c) => c.query("select public.release_reservations($1, $2)", [t, k2])); // idempotent
    expect(await batchCounts(batchId)).toMatchObject({ reserved_qty: 0, committed_qty: 0 });
    await expect(
      asService((c) => c.query("select * from public.confirm_reservations($1, $2)", [t, k1])),
    ).rejects.toThrow(/hold_closed/);
  });

  it("capacity cannot be lowered below what is already held", async () => {
    const t = await createTenant();
    const { batchId } = await createBatch(t, 5);
    await reserve(t, holdKey(), [{ batch_id: batchId, quantity: 3 }]);
    await expect(
      asService((c) => c.query("select public.set_batch_capacity($1, $2, 2)", [t, batchId])),
    ).rejects.toThrow(/capacity_below_held/);
    await asService((c) => c.query("select public.set_batch_capacity($1, $2, 3)", [t, batchId]));
    expect((await batchCounts(batchId)).total_capacity).toBe(3);
  });
});

describe("background jobs", () => {
  it("reserving schedules exactly one expiry job per hold", async () => {
    const t = await createTenant();
    const { batchId } = await createBatch(t, 5);
    const key = holdKey();
    await reserve(t, key, [{ batch_id: batchId, quantity: 1 }]);
    await reserve(t, key, [{ batch_id: batchId, quantity: 1 }]);
    const { rows } = await pool.query(
      "select status, run_at from public.background_jobs where dedupe_key = $1",
      [`reservation.expire:${t}:${key}`],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("queued");
  });

  it("concurrent workers never claim the same job", async () => {
    await pool.query("update public.background_jobs set status = 'succeeded' where status in ('queued','running')");
    for (let i = 0; i < 20; i++) {
      await pool.query("insert into public.background_jobs (job_type, payload) values ('test.noop', '{}')");
    }
    const claims = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        asService((c) => c.query("select id from public.claim_jobs($1, 10)", [`w${i}`])),
      ),
    );
    const ids = claims.flatMap((r) => r.rows.map((x) => x.id));
    expect(ids).toHaveLength(20);
    expect(new Set(ids).size).toBe(20);
  });

  it("failed jobs back off and go dead after max attempts", async () => {
    const { rows } = await pool.query(
      "insert into public.background_jobs (job_type, max_attempts) values ('test.flaky', 2) returning id",
    );
    const id = rows[0].id;
    const claimAndFail = async () => {
      await pool.query("update public.background_jobs set run_at = now() - interval '1 second' where id = $1", [id]);
      await asService((c) => c.query("select * from public.claim_jobs('w-flaky', 100)"));
      return (await asService((c) => c.query("select public.fail_job($1, 'w-flaky', 'boom') s", [id]))).rows[0].s;
    };
    expect(await claimAndFail()).toBe("queued");
    expect(await claimAndFail()).toBe("dead");
  });

  it("confirming a hold retires its pending expiry job", async () => {
    const t = await createTenant();
    const { batchId } = await createBatch(t, 5);
    const key = holdKey();
    await reserve(t, key, [{ batch_id: batchId, quantity: 1 }]);
    await asService((c) => c.query("select * from public.confirm_reservations($1, $2)", [t, key]));
    const { rows } = await pool.query("select status from public.background_jobs where dedupe_key = $1", [
      `reservation.expire:${t}:${key}`,
    ]);
    expect(rows[0].status).toBe("succeeded");
  });
});
