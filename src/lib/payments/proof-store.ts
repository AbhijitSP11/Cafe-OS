import { randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

export const PROOF_BUCKET = "payment-proofs";
export const MAX_PROOF_BYTES = 5 * 1024 * 1024;

/** Detect the image type from its first bytes; the sender's MIME type is not trusted. */
export function sniffImage(b: Uint8Array): { ext: string; mime: string } | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: "jpg", mime: "image/jpeg" };
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { ext: "png", mime: "image/png" };
  if (b.length >= 12 && String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP")
    return { ext: "webp", mime: "image/webp" };
  return null;
}

export type ProofUpload = { ok: true; path: string } | { ok: false; message: string };

/** Store screenshot bytes under <tenant>/<order>/ with the service-role client. */
export async function storeProof(db: SupabaseClient, tenantId: string, orderId: string, bytes: Uint8Array): Promise<ProofUpload> {
  if (bytes.byteLength > MAX_PROOF_BYTES) return { ok: false, message: "The screenshot must be 5 MB or smaller." };
  const kind = sniffImage(bytes);
  if (!kind) return { ok: false, message: "The screenshot must be a JPG, PNG or WebP image." };
  const path = `${tenantId}/${orderId}/${randomUUID()}.${kind.ext}`;
  const { error } = await db.storage.from(PROOF_BUCKET).upload(path, bytes, { contentType: kind.mime, upsert: false });
  if (error) {
    console.error("proof upload failed", error.message);
    return { ok: false, message: "Couldn't store the screenshot. Please try again." };
  }
  return { ok: true, path };
}
