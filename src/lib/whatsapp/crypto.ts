import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * Access tokens are stored encrypted (AES-256-GCM). The key comes from
 * WHATSAPP_TOKEN_KEY: 32 bytes, base64. Format: v1.<iv>.<tag>.<ciphertext>.
 */
function key(): Buffer {
  const raw = process.env.WHATSAPP_TOKEN_KEY;
  if (!raw) throw new Error("WHATSAPP_TOKEN_KEY is not set");
  const k = Buffer.from(raw, "base64");
  if (k.length !== 32) throw new Error("WHATSAPP_TOKEN_KEY must be 32 bytes, base64-encoded");
  return k;
}

export function encryptToken(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), ct.toString("base64")].join(".");
}

export function decryptToken(stored: string): string {
  const [v, iv, tag, ct] = stored.split(".");
  if (v !== "v1" || !iv || !tag || !ct) throw new Error("Unrecognised token format");
  const decipher = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(ct, "base64")), decipher.final()]).toString("utf8");
}
