import type { CatalogDay } from "@/lib/catalog";
import { formatPaise } from "@/lib/money";
import { upiPayLink } from "@/lib/payments/upi";
import { clip, type InMessage, type OutMessage } from "./types";

/**
 * The customer's WhatsApp ordering journey (BRD Module F), as a deterministic
 * state machine over reply buttons and lists. Free text is accepted only for
 * data entry (name, address, UTR) and a few keywords (menu, stop, start), never
 * to interpret an order. All writes go through `deps`, which call the same
 * database functions as the dashboard, so stock and slot rules are enforced
 * there, not here.
 */

export type Step = "idle" | "day" | "products" | "qty" | "cart" | "method" | "slot" | "name" | "address" | "review" | "payment";

export type Session = {
  step: Step;
  date?: string;
  cart: Record<string, number>;
  productId?: string;
  method?: "pickup" | "delivery";
  slotId?: string;
  name?: string;
  address?: string;
  orderKey?: string;
  orderId?: string;
  orderNumber?: number;
  proofPath?: string;
};

export const emptySession = (): Session => ({ step: "idle", cart: {} });

export type Business = {
  name: string;
  timezone: string;
  live: boolean;
  pickup: boolean;
  delivery: boolean;
  deliveryFeePaise: number;
  upiId: string | null;
  payeeName: string;
};

type PlacedOrder = { id: string; order_number: number; total_paise: number; expires_at: string | null };
type Result<T> = ({ ok: true } & T) | { ok: false; message: string };

export type BotDeps = {
  business: Business;
  catalog(): Promise<CatalogDay[]>;
  placeOrder(args: {
    key: string; name: string; items: { product_id: string; quantity: number }[];
    method: "pickup" | "delivery"; slotId: string; address: string | null;
  }): Promise<Result<{ order: PlacedOrder }>>;
  submitPayment(orderId: string, utr: string, proofPath: string | null): Promise<Result<{ duplicate: boolean }>>;
  storeScreenshot(orderId: string, mediaId: string): Promise<Result<{ path: string }>>;
  recentOrders(): Promise<{ order_number: number; status: string; total_paise: number }[]>;
  knownName(): Promise<string | null>;
  newKey(): string;
};

export type BotOutcome = { session: Session; replies: OutMessage[]; handoff?: boolean; consent?: "opt_in" | "opt_out" };

const STATUS_TEXT: Record<string, string> = {
  payment_pending: "waiting for payment",
  payment_review: "payment being checked",
  payment_rejected: "payment not accepted, please resend",
  confirmed: "confirmed",
  preparing: "being prepared",
  ready: "ready",
  dispatched: "out for delivery",
  completed: "completed",
  cancelled: "cancelled",
  expired: "expired",
};

export async function handle(deps: BotDeps, session: Session, msg: InMessage, profileName: string | null): Promise<BotOutcome> {
  const s: Session = { ...emptySession(), ...session, cart: { ...(session.cart ?? {}) } };
  const b = deps.business;
  const fmtTime = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: b.timezone, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  const fmtDay = (d: string) => new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
  const text = msg.kind === "text" ? msg.text.trim() : "";
  const word = text.toLowerCase();
  const id = msg.kind === "reply" ? msg.id : "";

  const welcome = (lead?: string): OutMessage => ({
    kind: "buttons",
    body: `${lead ? `${lead}\n\n` : ""}Hi${profileName ? ` ${profileName.split(" ")[0]}` : ""}! Welcome to *${b.name}*. We make fresh small batches every day. What would you like to do?`,
    buttons: [
      { id: "menu", title: "View menu" },
      { id: "orders", title: "My orders" },
      { id: "human", title: "Talk to us" },
    ],
  });
  const done = (replies: OutMessage[], extra: Partial<BotOutcome> = {}): BotOutcome => ({ session: s, replies, ...extra });
  // A reset keeps the last order so a late UTR or screenshot still reaches it.
  const reset = () => Object.assign(s, emptySession(), { orderId: s.orderId, orderNumber: s.orderNumber, proofPath: s.proofPath, name: s.name });

  // ---- Keywords that work from any step ---------------------------------
  if (word === "stop" || word === "unsubscribe") {
    return done([{ kind: "text", body: `You won't get order updates from ${b.name} any more. Send START to turn them back on.` }], { consent: "opt_out" });
  }
  if (word === "start") {
    return done([welcome("Order updates are on again.")], { consent: "opt_in" });
  }
  if (id === "human" || word === "help" || word === "agent" || word === "talk") {
    return done([{ kind: "text", body: `Thanks! Someone from ${b.name} will reply here soon. Send MENU at any time to order again.` }], { handoff: true });
  }
  if (!b.live) {
    return done([{ kind: "text", body: `${b.name} isn't taking orders on WhatsApp yet. Please check back soon.` }]);
  }
  if (word === "menu" || word === "hi" || word === "hello" || id === "home") {
    reset();
    return done([welcome()]);
  }
  if (id === "orders") {
    const orders = await deps.recentOrders();
    if (!orders.length) return done([welcome("You don't have any orders yet.")]);
    const lines = orders.map((o) => `#${o.order_number} · ${formatPaise(o.total_paise)} · ${STATUS_TEXT[o.status] ?? o.status}`);
    return done([{ kind: "buttons", body: `Your recent orders:\n${lines.join("\n")}`, buttons: [{ id: "menu", title: "Order again" }, { id: "human", title: "Talk to us" }] }]);
  }

  // ---- Payment: UTR text or a screenshot for the last order ------------------
  if (s.orderId) {
    if (msg.kind === "image") {
      const r = await deps.storeScreenshot(s.orderId, msg.mediaId);
      if (!r.ok) return done([{ kind: "text", body: r.message }]);
      s.proofPath = r.path;
      return done([{ kind: "text", body: "Got your screenshot, thanks. Now reply with the 12-digit UPI reference (UTR) from your payment app." }]);
    }
    const utr = text.replace(/\s/g, "");
    if (/^\d{12}$/.test(utr)) {
      const r = await deps.submitPayment(s.orderId, utr, s.proofPath ?? null);
      if (!r.ok) return done([{ kind: "text", body: r.message }]);
      const number = s.orderNumber;
      s.proofPath = undefined;
      return done([
        {
          kind: "text",
          body:
            `Thanks! We've received your payment reference for order #${number}. ` +
            `${b.name} will check it and confirm your order shortly. Your items are held for you meanwhile.`,
        },
      ]);
    }
    if (s.step === "payment" && text && !id) {
      return done([{ kind: "buttons", body: "Please reply with the 12-digit UPI reference (UTR), or send a screenshot of the payment.", buttons: [{ id: "menu", title: "New order" }, { id: "human", title: "Talk to us" }] }]);
    }
  }

  // ---- Ordering flow --------------------------------------------------------
  const days = async () => (await deps.catalog()).filter((d) => d.products.some((p) => p.left > 0));

  const productList = async (date: string, lead?: string): Promise<OutMessage[]> => {
    const day = (await deps.catalog()).find((d) => d.date === date);
    const available = (day?.products ?? []).filter((p) => p.left > 0);
    if (!available.length) return [welcome(`Sorry, everything for ${fmtDay(date)} is sold out.`)];
    s.step = "products";
    s.date = date;
    return [{
      kind: "list",
      header: `Menu · ${fmtDay(date)}`,
      body: `${lead ? `${lead}\n\n` : ""}Pick an item to add to your cart.`,
      button: "See items",
      rows: available.slice(0, 10).map((p) => ({ id: `prod:${p.productId}`, title: p.name, description: `${formatPaise(p.pricePaise)} · ${p.left} left${p.description ? ` · ${p.description}` : ""}` })),
    }];
  };

  const cartLines = async () => {
    const day = (await deps.catalog()).find((d) => d.date === s.date);
    const lines = Object.entries(s.cart)
      .filter(([, q]) => q > 0)
      .map(([pid, q]) => {
        const p = day?.products.find((x) => x.productId === pid);
        return { pid, q, name: p?.name ?? "Item", price: p?.pricePaise ?? 0 };
      });
    return { lines, subtotal: lines.reduce((t, l) => t + l.q * l.price, 0) };
  };

  const cartMessage = async (lead?: string): Promise<OutMessage[]> => {
    const { lines, subtotal } = await cartLines();
    if (!lines.length) return productList(s.date!, lead);
    s.step = "cart";
    return [{
      kind: "buttons",
      body: `${lead ? `${lead}\n\n` : ""}*Your cart (${fmtDay(s.date!)})*\n${lines.map((l) => `${l.q} × ${l.name} · ${formatPaise(l.q * l.price)}`).join("\n")}\n\nSubtotal: *${formatPaise(subtotal)}*`,
      buttons: [{ id: "add_more", title: "Add more" }, { id: "checkout", title: "Checkout" }, { id: "clear", title: "Clear cart" }],
    }];
  };

  const methodMessage = (): OutMessage[] => {
    if (b.pickup && b.delivery) {
      s.step = "method";
      return [{
        kind: "buttons",
        body: "How would you like to get your order?",
        buttons: [{ id: "m:pickup", title: "Pickup" }, { id: "m:delivery", title: clip(`Delivery +${formatPaise(b.deliveryFeePaise)}`, 20) }],
      }];
    }
    s.method = b.delivery ? "delivery" : "pickup";
    return [];
  };

  const slotMessage = async (): Promise<OutMessage[]> => {
    const day = (await deps.catalog()).find((d) => d.date === s.date);
    const slots = (day?.slots ?? []).filter((x) => x.method === s.method && x.left > 0);
    if (!slots.length) {
      s.step = "cart";
      return [{ kind: "buttons", body: `Sorry, there are no ${s.method} slots left for ${fmtDay(s.date!)}.`, buttons: [{ id: "checkout", title: "Try another way" }, { id: "menu", title: "Start over" }] }];
    }
    s.step = "slot";
    return [{
      kind: "list",
      body: `Choose a ${s.method} time for ${fmtDay(s.date!)}.`,
      button: "Choose time",
      rows: slots.slice(0, 10).map((x) => ({ id: `slot:${x.id}`, title: `${fmtTime(x.startsAt)} – ${fmtTime(x.endsAt)}`, description: `${x.left} left` })),
    }];
  };

  const askName = async (): Promise<OutMessage[]> => {
    s.step = "name";
    const known = s.name ?? (await deps.knownName()) ?? profileName;
    if (known) {
      return [{ kind: "buttons", body: `What name should we put on the order?\n\nTap below to use *${clip(known, 40)}*, or type another name.`, buttons: [{ id: `name:${clip(known, 200)}`, title: clip(`Use ${known.split(" ")[0]}`, 20) }] }];
    }
    return [{ kind: "text", body: "What name should we put on the order?" }];
  };

  const review = async (): Promise<OutMessage[]> => {
    const { lines, subtotal } = await cartLines();
    const day = (await deps.catalog()).find((d) => d.date === s.date);
    const slot = day?.slots.find((x) => x.id === s.slotId);
    const fee = s.method === "delivery" ? b.deliveryFeePaise : 0;
    s.step = "review";
    s.orderKey = s.orderKey ?? deps.newKey();
    return [{
      kind: "buttons",
      body:
        `*Please check your order*\n${lines.map((l) => `${l.q} × ${l.name} · ${formatPaise(l.q * l.price)}`).join("\n")}` +
        `${fee ? `\nDelivery · ${formatPaise(fee)}` : ""}\n*Total: ${formatPaise(subtotal + fee)}*\n\n` +
        `${s.method === "delivery" ? "Delivery" : "Pickup"}: ${fmtDay(s.date!)}${slot ? `, ${fmtTime(slot.startsAt)} – ${fmtTime(slot.endsAt)}` : ""}\n` +
        `Name: ${s.name}${s.address ? `\nAddress: ${s.address}` : ""}`,
      buttons: [{ id: "confirm", title: "Confirm order" }, { id: "edit", title: "Change items" }, { id: "cancel", title: "Cancel" }],
    }];
  };

  if (id === "menu") {
    const d = await days();
    if (!d.length) return done([welcome("Sorry, nothing is available to order right now.")]);
    s.cart = {};
    if (d.length === 1) return done(await productList(d[0].date));
    s.step = "day";
    return done([{
      kind: "list",
      body: "Which day would you like to order for?",
      button: "Choose day",
      rows: d.slice(0, 10).map((x) => ({ id: `day:${x.date}`, title: fmtDay(x.date), description: `${x.products.filter((p) => p.left > 0).length} items available` })),
    }]);
  }
  if (id.startsWith("day:")) {
    s.cart = {};
    return done(await productList(id.slice(4)));
  }
  if (id.startsWith("prod:") && s.date) {
    const pid = id.slice(5);
    const p = (await deps.catalog()).find((d) => d.date === s.date)?.products.find((x) => x.productId === pid);
    if (!p || p.left <= 0) return done(await productList(s.date, "Sorry, that item just sold out."));
    s.productId = pid;
    s.step = "qty";
    const max = Math.min(3, p.left);
    return done([{
      kind: "buttons",
      body: `How many *${p.name}* (${formatPaise(p.pricePaise)} each)?${p.left > 3 ? "\n\nFor more than 3, type a number." : ""}`,
      buttons: Array.from({ length: max }, (_, i) => ({ id: `qty:${i + 1}`, title: String(i + 1) })),
    }]);
  }
  if ((id.startsWith("qty:") || (s.step === "qty" && /^\d{1,2}$/.test(text))) && s.productId && s.date) {
    const qty = Number(id ? id.slice(4) : text);
    const p = (await deps.catalog()).find((d) => d.date === s.date)?.products.find((x) => x.productId === s.productId);
    if (!p || qty < 1) return done(await productList(s.date));
    const total = Math.min((s.cart[p.productId] ?? 0) + qty, p.left);
    s.cart[p.productId] = total;
    s.productId = undefined;
    return done(await cartMessage(total < qty ? `Only ${p.left} left, so we added ${total}.` : undefined));
  }
  if (id === "add_more" && s.date) return done(await productList(s.date));
  if (id === "edit" && s.date) {
    s.orderKey = undefined;
    return done(await cartMessage());
  }
  if (id === "clear" || id === "cancel") {
    reset();
    return done([welcome(id === "cancel" ? "No problem, nothing was reserved." : "Your cart is empty.")]);
  }
  if (id === "checkout" && s.date && Object.keys(s.cart).length) {
    s.slotId = undefined;
    const m = methodMessage();
    if (m.length) return done(m);
    return done(await slotMessage());
  }
  if (id.startsWith("m:") && s.date) {
    s.method = id === "m:delivery" ? "delivery" : "pickup";
    return done(await slotMessage());
  }
  if (id.startsWith("slot:") && s.date) {
    s.slotId = id.slice(5);
    return done(await askName());
  }
  if (s.step === "name" && (id.startsWith("name:") || text)) {
    const name = (id.startsWith("name:") ? id.slice(5) : text).trim();
    if (name.length < 2 || name.length > 60) return done([{ kind: "text", body: "Please send a name between 2 and 60 characters." }]);
    s.name = name;
    if (s.method === "delivery") {
      s.step = "address";
      return done([{ kind: "text", body: "Please send the full delivery address, with a landmark." }]);
    }
    return done(await review());
  }
  if (s.step === "address" && text) {
    if (text.length < 10 || text.length > 300) return done([{ kind: "text", body: "Please send the full address (at least 10 characters)." }]);
    s.address = text;
    return done(await review());
  }
  if (id === "confirm" && s.step === "review" && s.date && s.slotId && s.method && s.name && s.orderKey) {
    const items = Object.entries(s.cart).filter(([, q]) => q > 0).map(([product_id, quantity]) => ({ product_id, quantity }));
    const r = await deps.placeOrder({ key: s.orderKey, name: s.name, items, method: s.method, slotId: s.slotId, address: s.method === "delivery" ? s.address ?? null : null });
    if (!r.ok) {
      s.orderKey = undefined;
      return done([{ kind: "buttons", body: `Sorry, we couldn't reserve that: ${r.message}`, buttons: [{ id: "edit", title: "Change items" }, { id: "menu", title: "Start over" }] }]);
    }
    const o = r.order;
    s.orderId = o.id;
    s.orderNumber = o.order_number;
    s.proofPath = undefined;
    reset();
    s.step = "payment";
    const replies: OutMessage[] = [{
      kind: "text",
      body:
        `Order *#${o.order_number}* is reserved for *${formatPaise(o.total_paise)}*.` +
        `${o.expires_at ? ` Please pay by *${fmtTime(o.expires_at)}*, or the reservation is released.` : ""}` +
        ` It is confirmed once ${b.name} has checked your payment.`,
    }];
    if (b.upiId) {
      const link = upiPayLink({ upiId: b.upiId, payeeName: b.payeeName, amountPaise: o.total_paise, note: `Order #${o.order_number}` });
      replies.push({
        kind: "text",
        body:
          `*How to pay*\nUPI ID: ${b.upiId} (${b.payeeName})\nAmount: ${formatPaise(o.total_paise)}\nNote: Order #${o.order_number}\n\n` +
          `Tap to pay from a UPI app: ${link}\n\nAfter paying, reply here with the *12-digit UTR* from your payment app. You can also send a screenshot.`,
      });
    } else {
      replies.push({ kind: "text", body: `${b.name} will share payment details with you here shortly.` });
    }
    return done(replies);
  }

  // Anything else: show where they are, or the welcome menu.
  if (s.step === "cart" && s.date) return done(await cartMessage());
  if (s.step === "review") return done(await review());
  if (s.step === "name") return done(await askName());
  if (msg.kind === "unsupported" || msg.kind === "image") return done([welcome("Sorry, I can only read button taps and short replies here.")]);
  return done([welcome()]);
}
