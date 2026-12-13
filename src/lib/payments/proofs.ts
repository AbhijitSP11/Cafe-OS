import "server-only";
import { randomUUID } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";

export const PROOF_BUCKET = "payment-proofs";
export const MAX_PROOF_BYTES = 5 * 1024 * 1024;

/** Detect the image type from its first bytes; the browser's MIME type is not trusted. */
export function sniffImage(bytes: Uint8Array): { ext: string; mime: string } | null {
  const b = bytes;
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { ext: "jpg", mime: "image/jpeg" };
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { ext: "png", mime: "image/png" };
  if (b.length >= 12 && String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP")
    return { ext: "webp", mime: "image/webp" };
  return null;
}

export type ProofUpload = { ok: true; path: string } | { ok: false; message: string };

/** Store a screenshot under <tenant>/<order>/. Returns the object path. */
export async function uploadProof(tenantId: string, orderId: string, file: File): Promise<ProofUpload> {
  if (file.size > MAX_PROOF_BYTES) return { ok: false, message: "The screenshot must be 5 MB or smaller." };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const kind = sniffImage(bytes);
  if (!kind) return { ok: false, message: "The screenshot must be a JPG, PNG or WebP image." };
  const path = `${tenantId}/${orderId}/${randomUUID()}.${kind.ext}`;
  const { error } = await createAdminClient().storage.from(PROOF_BUCKET).upload(path, bytes, { contentType: kind.mime, upsert: false });
  if (error) {
    console.error("proof upload failed", error.message);
    return { ok: false, message: "Couldn't store the screenshot. Please try again." };
  }
  return { ok: true, path };
}

export async function removeProof(path: string) {
  await createAdminClient().storage.from(PROOF_BUCKET).remove([path]);
}

/**
 * Short-lived signed URLs. Callers must already have checked payments.verify
 * for the tenant, and paths must belong to that tenant.
 */
export async function signedProofUrls(tenantId: string, paths: string[], seconds = 300): Promise<Record<string, string>> {
  const own = paths.filter((p) => p.startsWith(`${tenantId}/`));
  if (!own.length) return {};
  const { data, error } = await createAdminClient().storage.from(PROOF_BUCKET).createSignedUrls(own, seconds);
  if (error || !data) return {};
  return Object.fromEntries(data.filter((d) => d.signedUrl && d.path).map((d) => [d.path as string, d.signedUrl as string]));
}
