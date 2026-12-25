export const toHex = (bytes: Uint8Array): string =>
  [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");

export const fromHex = (hex: string): Uint8Array =>
  Uint8Array.from(hex.match(/../gu) ?? [], (byte) => Number.parseInt(byte, 16));

/** Bytes that no other thread can change, so they are hashed without a copy. */
export type Bytes = Uint8Array<ArrayBuffer>;

export const digestForm = /^[0-9a-f]{64}$/u;

/** SHA-256 in lower-case hex. */
export async function digestOf(content: Bytes): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest("SHA-256", content)));
}
