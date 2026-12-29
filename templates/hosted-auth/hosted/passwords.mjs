/* global crypto */
import { scrypt } from "@noble/hashes/scrypt.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

function derive(input, { version, salt, N, r, p }) {
  if (version !== "scrypt-v1" || N !== 16384 || r !== 8 || p !== 5 ||
      typeof salt !== "string" || !/^[0-9a-f]{32}$/.test(salt)) throw new Error("Unsupported credential format");
  return scrypt(input, hexToBytes(salt), { N, r, p, dkLen: 32, maxmem: 20 * 1024 * 1024 });
}

// Teams supplies a fresh salt for every change and bounds the submitted password.
export const passwords = {
  mailPurpose: "password-set",
  async hash(input, params) {
    return bytesToHex(derive(input, params));
  },
  async verify(input, record) {
    if (typeof record.result !== "string" || !/^[0-9a-f]{64}$/.test(record.result)) return false;
    return crypto.subtle.timingSafeEqual(derive(input, record), hexToBytes(record.result));
  },
};
