import type { InMessage } from "./types";

/** One inbound customer message from a Cloud API webhook, already routed by phone_number_id. */
export type ParsedMessage = {
  phoneNumberId: string;
  waMessageId: string;
  from: string; // E.164 with +
  profileName: string | null;
  type: string;
  message: InMessage;
  raw: unknown;
};
export type ParsedStatus = { waMessageId: string; status: string; error: string | null };

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === "string" ? v : "");

export function toInMessage(m: Obj): InMessage {
  const type = str(m.type);
  if (type === "text") return { kind: "text", text: str(obj(m.text).body) };
  if (type === "interactive") {
    const i = obj(m.interactive);
    const reply = obj(i.type === "list_reply" ? i.list_reply : i.button_reply);
    return { kind: "reply", id: str(reply.id), title: str(reply.title) };
  }
  if (type === "button") return { kind: "reply", id: str(obj(m.button).payload), title: str(obj(m.button).text) };
  if (type === "image") return { kind: "image", mediaId: str(obj(m.image).id), caption: str(obj(m.image).caption) || undefined };
  return { kind: "unsupported", type };
}

/** Extract messages and delivery statuses from a webhook body. Unknown shapes are skipped. */
export function parseWebhook(body: unknown): { messages: ParsedMessage[]; statuses: ParsedStatus[] } {
  const messages: ParsedMessage[] = [];
  const statuses: ParsedStatus[] = [];
  if (obj(body).object !== "whatsapp_business_account") return { messages, statuses };
  for (const entry of arr(obj(body).entry)) {
    for (const change of arr(obj(entry).changes)) {
      const value = obj(obj(change).value);
      const phoneNumberId = str(obj(value.metadata).phone_number_id);
      const names = new Map(arr(value.contacts).map((c) => [str(obj(c).wa_id), str(obj(obj(c).profile).name) || null]));
      for (const raw of arr(value.messages)) {
        const m = obj(raw);
        const from = str(m.from).replace(/\D/g, "");
        const id = str(m.id);
        if (!phoneNumberId || !from || !id) continue;
        messages.push({
          phoneNumberId,
          waMessageId: id,
          from: `+${from}`,
          profileName: names.get(from) ?? null,
          type: str(m.type),
          message: toInMessage(m),
          raw,
        });
      }
      for (const raw of arr(value.statuses)) {
        const s = obj(raw);
        const err = obj(arr(s.errors)[0]);
        if (str(s.id)) statuses.push({ waMessageId: str(s.id), status: str(s.status), error: str(err.title) || str(err.message) || null });
      }
    }
  }
  return { messages, statuses };
}
