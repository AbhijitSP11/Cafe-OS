"use client";

import * as React from "react";
import { ImagePlus, List, Send, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import type { OutMessage } from "@/lib/whatsapp/types";
import { sendSandboxMessage } from "./actions";

type Entry = { from: "customer"; text: string } | { from: "business"; message: OutMessage } | { from: "system"; text: string };

/** Renders WhatsApp-style formatting: *bold* and line breaks. */
function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split("\n").map((line, i) => (
        <React.Fragment key={i}>
          {i ? <br /> : null}
          {line.split(/(\*[^*]+\*)/g).map((part, j) => (part.startsWith("*") && part.endsWith("*") && part.length > 2 ? <strong key={j}>{part.slice(1, -1)}</strong> : part))}
        </React.Fragment>
      ))}
    </>
  );
}

export function WhatsAppSandbox({ businessName }: { businessName: string }) {
  const [phone, setPhone] = React.useState("+919811100001");
  const [name, setName] = React.useState("Test Customer");
  const [text, setText] = React.useState("");
  const [log, setLog] = React.useState<Entry[]>([]);
  const [pending, start] = React.useTransition();
  const fileRef = React.useRef<HTMLInputElement>(null);
  const endRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [log]);

  function push(entry: Entry) {
    setLog((l) => [...l, entry]);
  }
  function deliver(r: Awaited<ReturnType<typeof sendSandboxMessage>>) {
    if (!r.ok) return push({ from: "system", text: r.message });
    r.replies.forEach((m) => push({ from: "business", message: m }));
    if (r.handoff && !r.replies.length) push({ from: "system", text: "Handed to a person: the bot stays quiet until the customer sends MENU or you resume it." });
  }
  function send(message: { kind: "text"; text: string } | { kind: "reply"; id: string; title: string }) {
    push({ from: "customer", text: message.kind === "text" ? message.text : message.title });
    start(async () => deliver(await sendSandboxMessage({ phone, name, message })));
  }
  function sendImage() {
    const file = fileRef.current?.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.set("phone", phone);
    fd.set("file", file);
    push({ from: "customer", text: `📎 ${file.name}` });
    if (fileRef.current) fileRef.current.value = "";
    start(async () => deliver(await sendSandboxMessage(null, fd)));
  }

  return (
    <Card className="overflow-hidden">
      <CardHeader className="border-b border-border">
        <CardTitle className="text-sm">Bot sandbox · {businessName}</CardTitle>
        <p role="note" className="mt-2 flex items-start gap-2 text-xs text-warning">
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          Development only. Runs the real WhatsApp bot and creates real orders (marked as simulator), but replies show here instead of being sent.
        </p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5"><Label htmlFor="sb-phone">Customer number</Label><Input id="sb-phone" value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
          <div className="flex flex-col gap-1.5"><Label htmlFor="sb-name">WhatsApp profile name</Label><Input id="sb-name" value={name} onChange={(e) => setName(e.target.value)} /></div>
        </div>
      </CardHeader>
      <CardContent className="flex h-[32rem] flex-col gap-0 bg-tint/[0.02] p-0">
        <div className="flex flex-1 flex-col gap-2 overflow-y-auto p-4 text-sm" aria-live="polite">
          {!log.length ? <p className="m-auto text-center text-xs text-muted-foreground">Say “hi” to start, like a customer would.</p> : null}
          {log.map((e, i) =>
            e.from === "customer" ? (
              <div key={i} className="ml-auto max-w-[80%] rounded-lg rounded-tr-none bg-success/15 px-3 py-2">{e.text}</div>
            ) : e.from === "system" ? (
              <p key={i} className="mx-auto max-w-[90%] rounded-md bg-muted px-3 py-1.5 text-center text-xs text-muted-foreground">{e.text}</p>
            ) : (
              <BusinessBubble key={i} m={e.message} disabled={pending} onReply={(id, title) => send({ kind: "reply", id, title })} />
            ),
          )}
          {pending ? <p className="text-xs text-muted-foreground">typing…</p> : null}
          <div ref={endRef} />
        </div>
        <form className="flex items-center gap-2 border-t border-border bg-card p-3" onSubmit={(e) => { e.preventDefault(); if (text.trim()) { send({ kind: "text", text: text.trim() }); setText(""); } }}>
          <label className="cursor-pointer rounded-md p-2 text-muted-foreground hover:bg-muted hover:text-foreground" title="Send a payment screenshot">
            <ImagePlus className="size-4" aria-hidden /><span className="sr-only">Send image</span>
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={sendImage} />
          </label>
          <Input aria-label="Message" value={text} onChange={(e) => setText(e.target.value)} placeholder="Type a message" />
          <Button type="submit" size="icon" disabled={pending || !text.trim()} aria-label="Send"><Send /></Button>
        </form>
      </CardContent>
    </Card>
  );
}

function BusinessBubble({ m, onReply, disabled }: { m: OutMessage; onReply: (id: string, title: string) => void; disabled: boolean }) {
  const [open, setOpen] = React.useState(false);
  const body = m.kind === "image" ? m.caption ?? "[image]" : m.body;
  return (
    <div className="flex max-w-[85%] flex-col gap-1">
      <div className="rounded-lg rounded-tl-none border border-border bg-card px-3 py-2">
        {m.kind === "list" && m.header ? <p className="mb-1 font-semibold">{m.header}</p> : null}
        <p className="break-words"><Rich text={body} /></p>
      </div>
      {m.kind === "buttons" ? (
        <div className="flex flex-wrap gap-1">
          {m.buttons.map((b) => (
            <button key={b.id} type="button" disabled={disabled} onClick={() => onReply(b.id, b.title)}
              className="rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-info hover:bg-muted disabled:opacity-50">{b.title}</button>
          ))}
        </div>
      ) : null}
      {m.kind === "list" ? (
        <div className="flex flex-col gap-1">
          <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
            className="flex items-center justify-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-info hover:bg-muted">
            <List className="size-3.5" aria-hidden />{m.button}
          </button>
          {open ? (
            <ul className="overflow-hidden rounded-md border border-border bg-card">
              {m.rows.map((r) => (
                <li key={r.id}>
                  <button type="button" disabled={disabled} onClick={() => { setOpen(false); onReply(r.id, r.title); }}
                    className={cn("flex w-full flex-col items-start border-t border-border px-3 py-2 text-left first:border-t-0 hover:bg-muted disabled:opacity-50")}>
                    <span className="text-sm">{r.title}</span>
                    {r.description ? <span className="text-xs text-muted-foreground">{r.description}</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
