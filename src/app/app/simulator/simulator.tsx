"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Minus, Plus, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Textarea } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatPaise } from "@/lib/money";
import { cn } from "@/lib/utils";
import { placeSimulatedOrder, submitSimulatedPayment, type PaymentSubmitResult, type SimulatorResult } from "./actions";

export type SimDay = {
  date: string;
  slots: { id: string; method: "pickup" | "delivery"; startsAt: string; endsAt: string; left: number }[];
  products: { productId: string; name: string; description: string | null; pricePaise: number; left: number; open: boolean }[];
};

type Business = { name: string; live: boolean; pickup: boolean; delivery: boolean; deliveryFeePaise: number; timezone: string };
type Step = "welcome" | "menu" | "fulfilment" | "details" | "done";

function newKey() {
  return `sim_${crypto.randomUUID()}`;
}

export function Simulator({ business, days }: { business: Business; days: SimDay[] }) {
  const router = useRouter();
  const fmtTime = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: business.timezone, hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  const fmtDay = (d: string) => new Intl.DateTimeFormat("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));

  const [step, setStep] = React.useState<Step>("welcome");
  const [date, setDate] = React.useState(days[0]?.date ?? "");
  const [cart, setCart] = React.useState<Record<string, number>>({});
  const [method, setMethod] = React.useState<"pickup" | "delivery">(business.pickup ? "pickup" : "delivery");
  const [slotId, setSlotId] = React.useState("");
  const [name, setName] = React.useState("");
  const [phone, setPhone] = React.useState("+91");
  const [address, setAddress] = React.useState("");
  const [notes, setNotes] = React.useState("");
  const [key, setKey] = React.useState(newKey);
  const [result, setResult] = React.useState<SimulatorResult | null>(null);
  const [submits, setSubmits] = React.useState(0);
  const [pending, startTransition] = React.useTransition();
  const [utr, setUtr] = React.useState("");
  const [payResult, setPayResult] = React.useState<PaymentSubmitResult | null>(null);
  const [paying, startPaying] = React.useTransition();
  const fileRef = React.useRef<HTMLInputElement>(null);

  const day = days.find((d) => d.date === date);
  const lines = (day?.products ?? []).filter((p) => cart[p.productId]);
  const subtotal = lines.reduce((s, p) => s + p.pricePaise * cart[p.productId], 0);
  const fee = method === "delivery" ? business.deliveryFeePaise : 0;
  const slots = (day?.slots ?? []).filter((s) => s.method === method);

  const setQty = (id: string, qty: number) => setCart((c) => ({ ...c, [id]: Math.max(0, qty) }));

  function submit() {
    startTransition(async () => {
      const r = await placeSimulatedOrder({
        idempotency_key: key, phone, name, method, slot_id: slotId, address, notes,
        items: lines.map((p) => ({ product_id: p.productId, quantity: cart[p.productId] })),
      });
      setResult(r);
      setSubmits((n) => n + 1);
      if (r.ok) {
        setStep("done");
        router.refresh();
      }
    });
  }

  function reset() {
    setStep("welcome"); setCart({}); setSlotId(""); setResult(null); setSubmits(0); setKey(newKey());
    setUtr(""); setPayResult(null);
  }

  function submitPayment(orderId: string) {
    const fd = new FormData();
    fd.set("order_id", orderId);
    fd.set("utr", utr);
    const file = fileRef.current?.files?.[0];
    if (file) fd.set("screenshot", file);
    startPaying(async () => {
      const r = await submitSimulatedPayment(fd);
      setPayResult(r);
      if (r.ok) router.refresh();
    });
  }

  const fieldError = (f: string) => (result && !result.ok ? result.fieldErrors?.[f]?.[0] : undefined);

  return (
    <div className="grid gap-6 lg:grid-cols-[26rem_1fr] *:min-w-0">
      <div className="flex flex-col gap-3">
        <div role="note" className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <p><strong>Development only.</strong> This simulator stands in for WhatsApp until the Meta integration is connected. Orders it creates are real records for {business.name}.</p>
        </div>
        {!business.live ? <p className="text-sm text-destructive">This business isn&apos;t active yet, so orders will be refused.</p> : null}

        <Card className="overflow-hidden">
          <CardHeader className="border-b border-border bg-success/10 py-3">
            <CardTitle className="text-sm">{business.name} · WhatsApp (simulated)</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 p-4 text-sm">
            {step === "welcome" ? (
              <>
                <Bubble>Hi! Welcome to <strong>{business.name}</strong>. We make fresh small batches every day. Tap below to see what&apos;s available.</Bubble>
                <Button onClick={() => setStep("menu")} disabled={!days.length}>View menu</Button>
                {!days.length ? <p className="text-xs text-muted-foreground">No batches or slots in the next 7 days. Add them under Inventory.</p> : null}
              </>
            ) : null}

            {step === "menu" ? (
              <>
                <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Day">
                  {days.map((d) => (
                    <button key={d.date} type="button" role="radio" aria-checked={d.date === date}
                      onClick={() => { setDate(d.date); setCart({}); setSlotId(""); }}
                      className={cn("rounded-full border border-border px-3 py-1 text-xs", d.date === date && "border-brand/50 bg-brand/10 text-foreground")}>
                      {fmtDay(d.date)}
                    </button>
                  ))}
                </div>
                <ul className="flex flex-col gap-2">
                  {(day?.products ?? []).map((p) => (
                    <li key={p.productId} className="flex items-center justify-between gap-3 rounded-md border border-border p-3">
                      <div>
                        <p className="font-medium">{p.name} · {formatPaise(p.pricePaise)}</p>
                        <p className={cn("text-xs", p.left > 0 ? "text-muted-foreground" : "text-destructive")}>{p.left > 0 ? `${p.left} left` : "Sold out"}</p>
                      </div>
                      <div className="flex items-center gap-1">
                        <Button size="icon" variant="outline" aria-label={`Remove one ${p.name}`} onClick={() => setQty(p.productId, (cart[p.productId] ?? 0) - 1)} disabled={!cart[p.productId]}><Minus /></Button>
                        <span className="w-6 text-center tabular-nums" aria-live="polite">{cart[p.productId] ?? 0}</span>
                        <Button size="icon" variant="outline" aria-label={`Add one ${p.name}`} onClick={() => setQty(p.productId, (cart[p.productId] ?? 0) + 1)} disabled={(cart[p.productId] ?? 0) >= p.left}><Plus /></Button>
                      </div>
                    </li>
                  ))}
                  {!day?.products.length ? <li className="text-muted-foreground">Nothing on the menu this day.</li> : null}
                </ul>
                <p className="text-right font-medium">Cart: {formatPaise(subtotal)}</p>
                <Button onClick={() => setStep("fulfilment")} disabled={!lines.length}>Continue to checkout</Button>
              </>
            ) : null}

            {step === "fulfilment" ? (
              <>
                <Bubble>How would you like to get your order?</Bubble>
                <div className="flex gap-2">
                  {business.pickup ? <Button variant={method === "pickup" ? "default" : "outline"} onClick={() => { setMethod("pickup"); setSlotId(""); }}>Pickup</Button> : null}
                  {business.delivery ? <Button variant={method === "delivery" ? "default" : "outline"} onClick={() => { setMethod("delivery"); setSlotId(""); }}>Delivery (+{formatPaise(business.deliveryFeePaise)})</Button> : null}
                </div>
                <Bubble>Pick a {method} slot for {fmtDay(date)}:</Bubble>
                <div className="flex flex-col gap-1" role="radiogroup" aria-label="Slot">
                  {slots.map((s) => (
                    <button key={s.id} type="button" role="radio" aria-checked={slotId === s.id} disabled={s.left <= 0}
                      onClick={() => setSlotId(s.id)}
                      className={cn("flex justify-between rounded-md border border-border px-3 py-2 text-left disabled:opacity-40", slotId === s.id && "border-brand/50 bg-brand/10")}>
                      <span>{fmtTime(s.startsAt)} – {fmtTime(s.endsAt)}</span>
                      <span className="text-xs text-muted-foreground">{s.left > 0 ? `${s.left} left` : "Full"}</span>
                    </button>
                  ))}
                  {!slots.length ? <p className="text-muted-foreground">No {method} slots this day.</p> : null}
                </div>
                <div className="flex justify-between gap-2">
                  <Button variant="ghost" onClick={() => setStep("menu")}>Back</Button>
                  <Button onClick={() => setStep("details")} disabled={!slotId}>Continue</Button>
                </div>
              </>
            ) : null}

            {step === "details" ? (
              <>
                <div className="flex flex-col gap-1.5"><Label htmlFor="sim-name">Name</Label><Input id="sim-name" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={fieldError("name") ? true : undefined} />{fieldError("name") ? <p className="text-xs text-destructive">{fieldError("name")}</p> : null}</div>
                <div className="flex flex-col gap-1.5"><Label htmlFor="sim-phone">WhatsApp number</Label><Input id="sim-phone" value={phone} onChange={(e) => setPhone(e.target.value)} aria-invalid={fieldError("phone") ? true : undefined} />{fieldError("phone") ? <p className="text-xs text-destructive">{fieldError("phone")}</p> : null}</div>
                {method === "delivery" ? (
                  <div className="flex flex-col gap-1.5"><Label htmlFor="sim-address">Delivery address</Label><Textarea id="sim-address" value={address} onChange={(e) => setAddress(e.target.value)} />{fieldError("address") ? <p className="text-xs text-destructive">{fieldError("address")}</p> : null}</div>
                ) : null}
                <div className="flex flex-col gap-1.5"><Label htmlFor="sim-notes">Special instructions (optional)</Label><Textarea id="sim-notes" value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
                <div className="rounded-md border border-border p-3">
                  {lines.map((p) => <p key={p.productId} className="flex justify-between"><span>{cart[p.productId]} × {p.name}</span><span className="tabular-nums">{formatPaise(p.pricePaise * cart[p.productId])}</span></p>)}
                  {fee ? <p className="flex justify-between text-muted-foreground"><span>Delivery</span><span>{formatPaise(fee)}</span></p> : null}
                  <p className="mt-1 flex justify-between border-t border-border pt-1 font-semibold"><span>Total</span><span className="tabular-nums">{formatPaise(subtotal + fee)}</span></p>
                </div>
                {result && !result.ok ? <p role="alert" className="text-destructive">{result.message}</p> : null}
                <div className="flex justify-between gap-2">
                  <Button variant="ghost" onClick={() => setStep("fulfilment")}>Back</Button>
                  <Button onClick={submit} disabled={pending}>{pending ? "Reserving…" : "Confirm and reserve"}</Button>
                </div>
              </>
            ) : null}

            {step === "done" && result?.ok ? (
              <>
                <Bubble>
                  Your order <strong>#{result.order.orderNumber}</strong> is <strong>reserved</strong> for {formatPaise(result.order.totalPaise)}.
                  {result.order.expiresAt ? <> Please pay by <strong>{fmtTime(result.order.expiresAt)}</strong> or the reservation is released.</> : null}
                  {" "}It is <strong>not confirmed</strong> until the business verifies your payment.
                </Bubble>
                {result.payment ? (
                  <div className="flex flex-col items-center gap-2 rounded-md border border-border p-3 text-center">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={result.payment.qrDataUrl} alt={`UPI QR code to pay ${formatPaise(result.order.totalPaise)} to ${result.payment.upiId}`} width={180} height={180} className="rounded bg-white p-1" />
                    <p>Pay <strong>{result.payment.upiId}</strong> ({result.payment.payeeName})</p>
                    <a href={result.payment.link} className="text-xs underline">Open in UPI app</a>
                  </div>
                ) : (
                  <p className="text-destructive">This business hasn&apos;t set a UPI ID yet.</p>
                )}
                {result.payment && !payResult?.ok ? (
                  <>
                    <Bubble>After paying, send us the 12-digit UPI reference (UTR) from your payment app. A screenshot helps but is optional.</Bubble>
                    <form className="flex flex-col gap-3 rounded-md border border-border p-3" onSubmit={(e) => { e.preventDefault(); submitPayment(result.order.id); }}>
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor="sim-utr">UTR / UPI reference</Label>
                        <Input id="sim-utr" inputMode="numeric" autoComplete="off" placeholder="12 digits" value={utr} onChange={(e) => setUtr(e.target.value)}
                          aria-invalid={payResult && !payResult.ok && payResult.fieldErrors?.utr ? true : undefined} />
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <Label htmlFor="sim-shot">Payment screenshot (optional)</Label>
                        <input id="sim-shot" ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp"
                          className="text-xs file:mr-3 file:rounded-md file:border file:border-border file:bg-transparent file:px-3 file:py-1.5 file:text-xs file:text-foreground" />
                      </div>
                      {payResult && !payResult.ok ? <p role="alert" className="text-destructive">{payResult.message}</p> : null}
                      <Button type="submit" disabled={paying || !utr.trim()}>{paying ? "Sending…" : "I've paid"}</Button>
                    </form>
                  </>
                ) : null}
                {payResult?.ok ? (
                  <Bubble>
                    Thanks! We&apos;ve received your payment reference for order <strong>#{result.order.orderNumber}</strong>. Your items are held while the business checks it, and we&apos;ll message you once it&apos;s confirmed.
                  </Bubble>
                ) : null}
                {payResult?.ok && payResult.duplicate ? (
                  <p className="text-xs text-warning" role="status">This UTR was already used on another order, so it will be flagged for the business.</p>
                ) : null}
                <div className="flex flex-wrap justify-between gap-2">
                  <Button variant="outline" onClick={submit} disabled={pending} title="Re-sends the same request, like a double tap on WhatsApp">
                    {pending ? "Sending…" : "Simulate duplicate tap"}
                  </Button>
                  <Button variant="ghost" onClick={reset}>Start a new order</Button>
                </div>
                {submits > 1 ? <p className="text-xs text-success" role="status">Sent {submits} times, still one order (#{result.order.orderNumber}).</p> : null}
              </>
            ) : null}
          </CardContent>
        </Card>
      </div>

      <Card className="self-start">
        <CardHeader><CardTitle>What this exercises</CardTitle></CardHeader>
        <CardContent className="flex flex-col gap-2 text-sm text-muted-foreground">
          <p>Deterministic buttons and lists only, like WhatsApp interactive messages. No free-text ordering.</p>
          <p>“Confirm and reserve” calls <code className="text-foreground">place_order</code>: stock and the slot are reserved atomically, prices are snapshotted, and the order waits for payment with an expiry.</p>
          <p>The worker (<code className="text-foreground">pnpm worker</code>) expires unpaid orders and releases their stock, even if the customer just leaves.</p>
          <p>“Simulate duplicate tap” re-sends the same request key: you still get one order.</p>
          <p>“I&apos;ve paid” sends the UTR and optional screenshot. The order moves to <em>Payment review</em> and its stock stays held. Only an owner approving it on the Payments screen confirms the order.</p>
        </CardContent>
      </Card>
    </div>
  );
}

function Bubble({ children }: { children: React.ReactNode }) {
  return <div className="max-w-[90%] rounded-lg rounded-tl-none bg-muted px-3 py-2">{children}</div>;
}
