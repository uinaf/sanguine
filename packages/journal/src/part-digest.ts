import { createHash } from "node:crypto";

/** Of a part and its place, so that one part in the place of another one is damage too. */
export const digestOf = (name: string, at: number, bytes: Uint8Array): Buffer =>
  createHash("sha256")
    .update(JSON.stringify([name, at]))
    .update(bytes)
    .digest();
