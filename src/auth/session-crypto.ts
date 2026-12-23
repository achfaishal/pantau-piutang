import { SESSION_TOKEN_BYTES } from "./session-config.js";

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join("");
}

export function createSecureSessionToken(cryptoApi: Crypto = globalThis.crypto): string {
  const bytes = new Uint8Array(SESSION_TOKEN_BYTES);
  cryptoApi.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export function createSecureSessionId(cryptoApi: Crypto = globalThis.crypto): string {
  return cryptoApi.randomUUID();
}

export async function hashSessionToken(
  rawToken: string,
  cryptoApi: Crypto = globalThis.crypto,
): Promise<string> {
  const digest = await cryptoApi.subtle.digest("SHA-256", new TextEncoder().encode(rawToken));
  return bytesToHex(new Uint8Array(digest));
}
