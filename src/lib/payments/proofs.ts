import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { MAX_PROOF_BYTES, PROOF_BUCKET, storeProof, type ProofUpload } from "./proof-store";

export { MAX_PROOF_BYTES, PROOF_BUCKET, sniffImage } from "./proof-store";

/** Store a screenshot under <tenant>/<order>/. Returns the object path. */
export async function uploadProof(tenantId: string, orderId: string, file: File): Promise<ProofUpload> {
  if (file.size > MAX_PROOF_BYTES) return { ok: false, message: "The screenshot must be 5 MB or smaller." };
  return storeProof(createAdminClient(), tenantId, orderId, new Uint8Array(await file.arrayBuffer()));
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
