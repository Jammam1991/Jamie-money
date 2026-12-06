import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "crypto";

// AES-256-GCM. Key comes from env var TAX_ID_ENCRYPTION_KEY (any string;
// we derive a 32-byte key from it with scrypt). Set this in Vercel.
//
// Ciphertext format (base64-encoded):  [16 byte salt][12 byte iv][16 byte tag][ciphertext]

const ALGO = "aes-256-gcm";

function getKey(salt: Buffer): Buffer {
  const secret = process.env.TAX_ID_ENCRYPTION_KEY;
  if (!secret) throw new Error("TAX_ID_ENCRYPTION_KEY env var is not set");
  return scryptSync(secret, salt, 32);
}

export function encryptTaxId(plain: string): string {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = getKey(salt);
  const cipher = createCipheriv(ALGO, key, iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([salt, iv, tag, enc]).toString("base64");
}

export function decryptTaxId(blob: string): string {
  const buf = Buffer.from(blob, "base64");
  const salt = buf.subarray(0, 16);
  const iv = buf.subarray(16, 28);
  const tag = buf.subarray(28, 44);
  const ct = buf.subarray(44);
  const key = getKey(salt);
  const decipher = createDecipheriv(ALGO, key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
}

export function normalizeTaxId(raw: string): { digits: string; last4: string } {
  const digits = raw.replace(/\D/g, "");
  return { digits, last4: digits.slice(-4) };
}

export function maskTaxId(last4: string | null, type: string | null): string {
  if (!last4) return "—";
  if (type === "ein") return `XX-XXX${last4.length === 4 ? last4 : "????"}`;
  return `XXX-XX-${last4.length === 4 ? last4 : "????"}`;
}
