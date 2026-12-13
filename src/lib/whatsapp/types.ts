/**
 * WhatsApp message shapes used by the bot. These map 1:1 onto Cloud API
 * interactive messages (reply buttons and lists), so ordering is always a
 * tap on a deterministic option, never free-text interpretation.
 */
export type Button = { id: string; title: string };
export type ListRow = { id: string; title: string; description?: string };

export type OutMessage =
  | { kind: "text"; body: string }
  | { kind: "buttons"; body: string; buttons: Button[]; footer?: string }
  | { kind: "list"; body: string; button: string; rows: ListRow[]; header?: string; footer?: string }
  | { kind: "image"; dataUrl?: string; link?: string; caption?: string };

export type InMessage =
  | { kind: "text"; text: string }
  | { kind: "reply"; id: string; title?: string }
  | { kind: "image"; mediaId: string; caption?: string }
  | { kind: "unsupported"; type: string };

/** Meta limits for interactive messages. */
export const LIMITS = { buttonTitle: 20, buttons: 3, rowTitle: 24, rowDescription: 72, rows: 10, listButton: 20, body: 1024 } as const;

export const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);
