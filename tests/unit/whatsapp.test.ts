import { createHmac, randomBytes } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { parseWebhook } from "@/lib/whatsapp/webhook";
import { verifySignature } from "@/lib/whatsapp/signature";
import { decryptToken, encryptToken } from "@/lib/whatsapp/crypto";
import { toGraphPayload } from "@/lib/whatsapp/cloud-api";
import { emptySession, handle, type BotDeps, type Session } from "@/lib/whatsapp/bot";
import { notificationText } from "@/lib/whatsapp/notify";
import type { InMessage, OutMessage } from "@/lib/whatsapp/types";

const webhook = (messages: unknown[], statuses: unknown[] = []) => ({
  object: "whatsapp_business_account",
  entry: [{ changes: [{ value: { metadata: { phone_number_id: "1065403522" }, contacts: [{ wa_id: "919800000001", profile: { name: "Asha K" } }], messages, statuses } }] }],
});

describe("webhook parsing", () => {
  it("reads text, button and list replies, images and statuses", () => {
    const { messages, statuses } = parseWebhook(
      webhook(
        [
          { from: "919800000001", id: "wamid.1", type: "text", text: { body: "hi" } },
          { from: "919800000001", id: "wamid.2", type: "interactive", interactive: { type: "button_reply", button_reply: { id: "menu", title: "View menu" } } },
          { from: "919800000001", id: "wamid.3", type: "interactive", interactive: { type: "list_reply", list_reply: { id: "prod:x", title: "Panwich" } } },
          { from: "919800000001", id: "wamid.4", type: "image", image: { id: "media1" } },
          { from: "919800000001", id: "wamid.5", type: "sticker", sticker: {} },
        ],
        [{ id: "wamid.out", status: "failed", errors: [{ title: "Re-engagement message" }] }],
      ),
    );
    expect(messages.map((m) => m.message)).toEqual([
      { kind: "text", text: "hi" },
      { kind: "reply", id: "menu", title: "View menu" },
      { kind: "reply", id: "prod:x", title: "Panwich" },
      { kind: "image", mediaId: "media1", caption: undefined },
      { kind: "unsupported", type: "sticker" },
    ]);
    expect(messages[0]).toMatchObject({ phoneNumberId: "1065403522", from: "+919800000001", profileName: "Asha K" });
    expect(statuses).toEqual([{ waMessageId: "wamid.out", status: "failed", error: "Re-engagement message" }]);
  });

  it("ignores other webhook objects", () => {
    expect(parseWebhook({ object: "page", entry: [] })).toEqual({ messages: [], statuses: [] });
  });
});

describe("signature and token encryption", () => {
  it("accepts only Meta's HMAC of the exact body", () => {
    const body = JSON.stringify({ a: 1 });
    const sig = `sha256=${createHmac("sha256", "secret").update(body).digest("hex")}`;
    expect(verifySignature(body, sig, "secret")).toBe(true);
    expect(verifySignature(body + " ", sig, "secret")).toBe(false);
    expect(verifySignature(body, sig, "other")).toBe(false);
    expect(verifySignature(body, null, "secret")).toBe(false);
    expect(verifySignature(body, sig, "")).toBe(false);
  });

  beforeAll(() => {
    process.env.WHATSAPP_TOKEN_KEY = randomBytes(32).toString("base64");
  });
  it("round-trips tokens and detects tampering", () => {
    const c = encryptToken("EAAG-token");
    expect(c).not.toContain("EAAG");
    expect(decryptToken(c)).toBe("EAAG-token");
    const parts = c.split(".");
    parts[3] = Buffer.from("x" + Buffer.from(parts[3], "base64").toString("latin1")).toString("base64");
    expect(() => decryptToken(parts.join("."))).toThrow();
  });
});

describe("Cloud API payloads", () => {
  it("clips to Meta's limits", () => {
    const p = toGraphPayload("+919800000001", {
      kind: "list", body: "b", button: "A very long list button label", rows: Array.from({ length: 12 }, (_, i) => ({ id: `r${i}`, title: "x".repeat(30) })),
    }) as { to: string; interactive: { action: { button: string; sections: { rows: { title: string }[] }[] } } };
    expect(p.to).toBe("919800000001");
    expect(p.interactive.action.button.length).toBeLessThanOrEqual(20);
    expect(p.interactive.action.sections[0].rows).toHaveLength(10);
    expect(p.interactive.action.sections[0].rows[0].title.length).toBeLessThanOrEqual(24);
  });
});

// ---------------------------------------------------------------------------
const DATE = "2026-12-14";
function fakeDeps(over: Partial<BotDeps> = {}) {
  const calls: { placed: unknown[]; paid: unknown[] } = { placed: [], paid: [] };
  const deps: BotDeps = {
    business: { name: "JKT's Panwich", timezone: "Asia/Kolkata", live: true, pickup: true, delivery: true, deliveryFeePaise: 4000, upiId: "jkt@okaxis", payeeName: "JKT" },
    catalog: async () => [{
      date: DATE,
      products: [
        { productId: "p1", name: "Classic Panwich", description: null, pricePaise: 14900, left: 5, open: true },
        { productId: "p2", name: "Sold Out Sub", description: null, pricePaise: 9900, left: 0, open: true },
      ],
      slots: [{ id: "s1", method: "pickup", startsAt: "2026-12-14T06:30:00Z", endsAt: "2026-12-14T07:30:00Z", left: 3 }],
    }],
    placeOrder: async (a) => (calls.placed.push(a), { ok: true, order: { id: "o1", order_number: 1001, total_paise: 29800, expires_at: "2026-12-13T18:00:00Z" } }),
    submitPayment: async (...a) => (calls.paid.push(a), { ok: true, duplicate: false }),
    storeScreenshot: async () => ({ ok: true, path: "t/o1/x.png" }),
    recentOrders: async () => [],
    knownName: async () => null,
    newKey: () => "wa_key",
    ...over,
  };
  return { deps, calls };
}

async function run(deps: BotDeps, steps: InMessage[]) {
  let session: Session = emptySession();
  let last: OutMessage[] = [];
  for (const m of steps) {
    const out = await handle(deps, session, m, "Asha K");
    session = out.session;
    last = out.replies;
  }
  return { session, last };
}
const tap = (id: string): InMessage => ({ kind: "reply", id });
const say = (text: string): InMessage => ({ kind: "text", text });

describe("ordering bot", () => {
  it("walks the full journey with taps and places one order", async () => {
    const { deps, calls } = fakeDeps();
    const r = await run(deps, [say("hi"), tap("menu"), tap("prod:p1"), tap("qty:2"), tap("checkout"), tap("m:pickup"), tap("slot:s1"), tap("name:Asha K"), tap("confirm")]);
    expect(calls.placed).toEqual([{ key: "wa_key", name: "Asha K", items: [{ product_id: "p1", quantity: 2 }], method: "pickup", slotId: "s1", address: null }]);
    expect(r.session).toMatchObject({ step: "payment", orderId: "o1", orderNumber: 1001, cart: {} });
    expect(r.last.map((m) => (m.kind === "text" ? m.body : "")).join("\n")).toMatch(/upi:\/\/pay\?pa=jkt%40okaxis/);
  });

  it("only lists items in stock and caps quantity at what's left", async () => {
    const { deps } = fakeDeps();
    const menu = await run(deps, [tap("menu")]);
    const list = menu.last[0] as Extract<OutMessage, { kind: "list" }>;
    expect(list.rows.map((r) => r.id)).toEqual(["prod:p1"]);
    const typed = await run(deps, [tap("menu"), tap("prod:p1"), say("9")]);
    expect(typed.session.cart).toEqual({ p1: 5 });
  });

  it("takes a UTR (and an earlier screenshot) for the reserved order", async () => {
    const { deps, calls } = fakeDeps();
    let { session } = await run(deps, [tap("menu"), tap("prod:p1"), tap("qty:1"), tap("checkout"), tap("m:pickup"), tap("slot:s1"), say("Asha"), tap("confirm")]);
    session = (await handle(deps, session, { kind: "image", mediaId: "m1" }, null)).session;
    expect(session.proofPath).toBe("t/o1/x.png");
    const out = await handle(deps, session, say("4123 4567 8901"), null);
    expect(calls.paid).toEqual([["o1", "412345678901", "t/o1/x.png"]]);
    expect((out.replies[0] as { body: string }).body).toMatch(/received your payment reference/);
    const bad = await handle(deps, out.session, say("12345"), null);
    expect((bad.replies[0] as { body: string }).body).toMatch(/12-digit/);
  });

  it("asks for an address for delivery and never interprets free text as an order", async () => {
    const { deps, calls } = fakeDeps();
    const r = await run(deps, [say("2 classic panwiches please")]);
    expect(r.session.cart).toEqual({});
    expect(r.last[0].kind).toBe("buttons");
    const d = await run(deps, [tap("menu"), tap("prod:p1"), tap("qty:1"), tap("checkout"), tap("m:delivery")]);
    expect((d.last[0] as { body: string }).body).toMatch(/no delivery slots/);
    expect(calls.placed).toHaveLength(0);
  });

  it("handles STOP, START and human handoff", async () => {
    const { deps } = fakeDeps();
    expect((await handle(deps, emptySession(), say("STOP"), null)).consent).toBe("opt_out");
    expect((await handle(deps, emptySession(), say("start"), null)).consent).toBe("opt_in");
    expect((await handle(deps, emptySession(), tap("human"), null)).handoff).toBe(true);
  });

  it("reports a failed reservation and lets the customer retry", async () => {
    const { deps } = fakeDeps({ placeOrder: async () => ({ ok: false, message: "That slot is full or closed." }) });
    const r = await run(deps, [tap("menu"), tap("prod:p1"), tap("qty:1"), tap("checkout"), tap("m:pickup"), tap("slot:s1"), say("Asha"), tap("confirm")]);
    expect((r.last[0] as { body: string }).body).toMatch(/slot is full/);
    expect(r.session.orderKey).toBeUndefined();
  });

  it("refuses orders while the business isn't live", async () => {
    const { deps } = fakeDeps();
    deps.business.live = false;
    const r = await run(deps, [tap("menu")]);
    expect((r.last[0] as { body: string }).body).toMatch(/isn't taking orders/);
  });
});

describe("notification text", () => {
  const o = { order_number: 1001, total_paise: 14900, fulfilment_method: "pickup" as const, slot_starts_at: "2026-12-14T06:30:00Z", slot_ends_at: "2026-12-14T07:30:00Z", cancel_reason: "out_of_stock" };
  it("explains each update in plain words", () => {
    const ctx = { business: "JKT's Panwich", timezone: "Asia/Kolkata" };
    expect(notificationText("order_confirmed", o, ctx).body).toMatch(/#1001.*confirmed/);
    expect(notificationText("order_cancelled", o, ctx).body).toMatch(/Out of stock/);
    expect(notificationText("payment_rejected", o, { ...ctx, note: "amount_mismatch" }).body).toMatch(/Amount doesn't match/);
  });
});
