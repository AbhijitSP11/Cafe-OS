"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { authorizeTenant } from "@/lib/auth/context";
import { createAdminClient } from "@/lib/supabase/admin";
import { audit } from "@/lib/audit";
import { fromError } from "@/lib/action-result";
import type { ActionState } from "@/lib/action-state";
import { simulatorEnabled } from "@/lib/simulator";
import { runConversation } from "@/lib/whatsapp/inbound";
import type { InMessage, OutMessage } from "@/lib/whatsapp/types";

const phone = z.string().regex(/^\+[1-9][0-9]{9,14}$/, "Use the full number with country code, e.g. +919800000001.");

/** Hand a conversation back to the bot after a person has helped the customer. */
export async function resumeBot(_: ActionState, formData: FormData): Promise<ActionState> {
  try {
    const ctx = await authorizeTenant("orders.manage");
    const parsed = phone.safeParse(formData.get("phone"));
    if (!parsed.success) return { ok: false, message: "Invalid number." };
    const { error } = await createAdminClient()
      .from("whatsapp_sessions")
      .update({ handoff: false, handoff_at: null })
      .eq("tenant_id", ctx.tenant.tenantId)
      .eq("phone", parsed.data);
    if (error) throw error;
    await audit({ tenantId: ctx.tenant.tenantId, actorUserId: ctx.user.id, action: "whatsapp.bot_resumed", entityType: "whatsapp_sessions", entityId: null, metadata: {} });
    revalidatePath("/app/whatsapp");
    return { ok: true, message: "The bot will answer this customer again." };
  } catch (e) {
    return fromError(e);
  }
}

const sandboxInput = z.object({
  phone,
  name: z.string().trim().max(60).optional(),
  message: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("text"), text: z.string().trim().min(1).max(1000) }),
    z.object({ kind: z.literal("reply"), id: z.string().min(1).max(256), title: z.string().max(100).optional() }),
  ]),
});

export type SandboxResult = { ok: true; replies: OutMessage[]; handoff: boolean } | { ok: false; message: string };

/**
 * Development sandbox: runs a message through the real bot and database
 * functions, but returns the replies instead of sending them to Meta.
 * Orders it creates are marked source=simulator.
 */
export async function sendSandboxMessage(input: unknown, screenshot?: FormData): Promise<SandboxResult> {
  if (!simulatorEnabled()) return { ok: false, message: "The sandbox is disabled in this environment." };
  try {
    const ctx = await authorizeTenant("orders.manage");
    let message: InMessage;
    let bytes: Uint8Array | null = null;
    let from: string;
    let name: string | null = null;
    if (screenshot) {
      const p = phone.safeParse(screenshot.get("phone"));
      const file = screenshot.get("file");
      if (!p.success || !(file instanceof File) || file.size === 0) return { ok: false, message: "Pick an image to send." };
      if (file.size > 5 * 1024 * 1024) return { ok: false, message: "Images must be 5 MB or smaller." };
      bytes = new Uint8Array(await file.arrayBuffer());
      message = { kind: "image", mediaId: "sandbox" };
      from = p.data;
    } else {
      const parsed = sandboxInput.safeParse(input);
      if (!parsed.success) return { ok: false, message: parsed.error.issues[0]?.message ?? "Invalid message." };
      message = parsed.data.message;
      from = parsed.data.phone;
      name = parsed.data.name || null;
    }
    const sent: OutMessage[] = [];
    const r = await runConversation(createAdminClient(), {
      tenantId: ctx.tenant.tenantId,
      phone: from,
      profileName: name,
      message,
      source: "simulator",
      transport: { send: async (_to, m) => (sent.push(m), null) },
      mediaBytes: async () => bytes,
    });
    return { ok: true, replies: sent, handoff: r.handoff };
  } catch (e) {
    console.error(e);
    return { ok: false, message: e instanceof Error && e.name === "AuthorizationError" ? e.message : "Something went wrong." };
  }
}
