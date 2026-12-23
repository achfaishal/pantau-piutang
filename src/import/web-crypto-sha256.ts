import type { Sha256Hasher } from "../domain/import/fingerprint.js";

export type WebCryptoSha256Port = Readonly<{
  subtle: Readonly<{
    digest(algorithm: string, data: BufferSource): Promise<ArrayBuffer>;
  }>;
}>;

export function createWebCryptoSha256Hasher(
  cryptoApi: WebCryptoSha256Port = globalThis.crypto,
): Sha256Hasher {
  return Object.freeze({
    async digest(input: Uint8Array): Promise<Uint8Array> {
      const data = Uint8Array.from(input);
      const result = await cryptoApi.subtle.digest("SHA-256", data);
      return new Uint8Array(result);
    },
  });
}
