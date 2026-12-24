// WebCrypto primitives shared by sessions, codes and the Google flow. Available in workerd and Node alike.
const encoder = new TextEncoder();

export function base64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
export function fromBase64url(value: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(value) || value.length % 4 === 1) return null;
  const binary = atob(value.replaceAll("-", "+").replaceAll("_", "/") + "=".repeat((4 - value.length % 4) % 4));
  return Uint8Array.from(binary, character => character.charCodeAt(0));
}
export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  return crypto.getRandomValues(new Uint8Array(length));
}
export function randomToken(length = 32): string {
  return base64url(randomBytes(length));
}
export function randomHex(length = 16): string {
  return Array.from(randomBytes(length), byte => byte.toString(16).padStart(2, "0")).join("");
}
export async function sha256Bytes(value: string): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}
export async function sha256Hex(value: string): Promise<string> {
  return Array.from(await sha256Bytes(value), byte => byte.toString(16).padStart(2, "0")).join("");
}
/** PKCE S256 challenge of a verifier (RFC 7636). */
export async function pkceChallenge(verifier: string): Promise<string> {
  return base64url(await sha256Bytes(verifier));
}

const keys = new Map<string, Promise<CryptoKey>>();
function hmacKey(secret: string): Promise<CryptoKey> {
  let key = keys.get(secret);
  if (!key) {
    key = crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
    if (keys.size > 4) keys.clear();
    keys.set(secret, key);
  }
  return key;
}
export async function hmacSign(secret: string, purpose: string, value: string): Promise<string> {
  return base64url(new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(secret), encoder.encode(`${purpose}:${value}`))));
}
/** Constant-time verification through WebCrypto; never compares signatures as strings. */
export async function hmacVerify(secret: string, purpose: string, value: string, signature: string): Promise<boolean> {
  const bytes = fromBase64url(signature);
  if (!bytes || bytes.length !== 32) return false;
  return crypto.subtle.verify("HMAC", await hmacKey(secret), bytes, encoder.encode(`${purpose}:${value}`));
}
