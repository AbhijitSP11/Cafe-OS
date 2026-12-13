import { LIMITS, clip, type OutMessage } from "./types";

/**
 * Minimal Meta WhatsApp Cloud API client. Credentials are placeholders until
 * a business number is connected: without a token, sends throw
 * WhatsAppNotConfigured and the caller records the notification as skipped.
 */
export class WhatsAppNotConfigured extends Error {
  constructor(message = "WhatsApp is not connected for this business") {
    super(message);
    this.name = "WhatsAppNotConfigured";
  }
}

export class WhatsAppApiError extends Error {
  constructor(message: string, readonly status: number, readonly retryable: boolean) {
    super(message);
    this.name = "WhatsAppApiError";
  }
}

export type Credentials = { phoneNumberId: string; accessToken: string };

const graph = () => `https://graph.facebook.com/${process.env.WHATSAPP_GRAPH_VERSION || "v23.0"}`;

/** Cloud API request body for one outbound message. */
export function toGraphPayload(to: string, m: OutMessage): Record<string, unknown> {
  const base = { messaging_product: "whatsapp", recipient_type: "individual", to: to.replace(/^\+/, "") };
  switch (m.kind) {
    case "text":
      return { ...base, type: "text", text: { body: clip(m.body, 4096), preview_url: false } };
    case "buttons":
      return {
        ...base,
        type: "interactive",
        interactive: {
          type: "button",
          body: { text: clip(m.body, LIMITS.body) },
          ...(m.footer ? { footer: { text: clip(m.footer, 60) } } : {}),
          action: {
            buttons: m.buttons.slice(0, LIMITS.buttons).map((b) => ({ type: "reply", reply: { id: b.id, title: clip(b.title, LIMITS.buttonTitle) } })),
          },
        },
      };
    case "list":
      return {
        ...base,
        type: "interactive",
        interactive: {
          type: "list",
          ...(m.header ? { header: { type: "text", text: clip(m.header, 60) } } : {}),
          body: { text: clip(m.body, LIMITS.body) },
          ...(m.footer ? { footer: { text: clip(m.footer, 60) } } : {}),
          action: {
            button: clip(m.button, LIMITS.listButton),
            sections: [
              {
                rows: m.rows.slice(0, LIMITS.rows).map((r) => ({
                  id: r.id,
                  title: clip(r.title, LIMITS.rowTitle),
                  ...(r.description ? { description: clip(r.description, LIMITS.rowDescription) } : {}),
                })),
              },
            ],
          },
        },
      };
    case "image":
      return { ...base, type: "image", image: { link: m.link, ...(m.caption ? { caption: clip(m.caption, 1024) } : {}) } };
  }
}

/** Template message for order updates outside the 24-hour service window. */
export function templatePayload(to: string, name: string, language: string, params: string[]) {
  return {
    messaging_product: "whatsapp",
    to: to.replace(/^\+/, ""),
    type: "template",
    template: {
      name,
      language: { code: language },
      components: [{ type: "body", parameters: params.map((text) => ({ type: "text", text })) }],
    },
  };
}

async function post(creds: Credentials, body: Record<string, unknown>): Promise<string> {
  const res = await fetch(`${graph()}/${creds.phoneNumberId}/messages`, {
    method: "POST",
    headers: { Authorization: `Bearer ${creds.accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message?: string } };
  if (!res.ok) {
    // 429 and 5xx are worth retrying; 4xx (bad number, template not approved…) are not.
    throw new WhatsAppApiError(json.error?.message ?? `WhatsApp API ${res.status}`, res.status, res.status === 429 || res.status >= 500);
  }
  const id = json.messages?.[0]?.id;
  if (!id) throw new WhatsAppApiError("WhatsApp API returned no message id", res.status, true);
  return id;
}

export const sendMessage = (creds: Credentials, to: string, m: OutMessage) => post(creds, toGraphPayload(to, m));
export const sendTemplate = (creds: Credentials, to: string, name: string, language: string, params: string[]) =>
  post(creds, templatePayload(to, name, language, params));

/** Download an inbound media item (payment screenshot). */
export async function downloadMedia(creds: Credentials, mediaId: string): Promise<{ bytes: Uint8Array; mime: string }> {
  const meta = await fetch(`${graph()}/${mediaId}`, { headers: { Authorization: `Bearer ${creds.accessToken}` }, signal: AbortSignal.timeout(15_000) });
  if (!meta.ok) throw new WhatsAppApiError(`Media lookup failed (${meta.status})`, meta.status, meta.status >= 500);
  const { url, mime_type, file_size } = (await meta.json()) as { url: string; mime_type: string; file_size?: number };
  if (file_size && file_size > 5 * 1024 * 1024) throw new WhatsAppApiError("Media larger than 5 MB", 413, false);
  const file = await fetch(url, { headers: { Authorization: `Bearer ${creds.accessToken}` }, signal: AbortSignal.timeout(30_000) });
  if (!file.ok) throw new WhatsAppApiError(`Media download failed (${file.status})`, file.status, file.status >= 500);
  return { bytes: new Uint8Array(await file.arrayBuffer()), mime: mime_type };
}
