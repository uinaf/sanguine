import { type Bytes, digestOf } from "./digest.ts";

export type Sized = { name: string; size: number };

/** Where the files of artifacts are. A name is `<canvas>/<artifact>/<name>`, all in hex. */
export interface Files {
  /**
   * Resolves only when the file survives a power cut. It fails when the name exists. After an error
   * the file can be there, whole or cut off. It can also arrive later, but only in a place whose
   * space is `unknown`: on a disk, nothing is on its way any more when `put` ends. Such a late file
   * is counted when its canvas opens again, so until then the canvas can go over its limit.
   */
  readonly put: (name: string, content: Uint8Array) => Promise<void>;
  readonly get: (name: string) => Promise<Bytes | "missing">;
  /** Every file whose `put` resolved before the call, in pages. Files that are cut off can be there. */
  readonly list: (canvas: string) => AsyncIterable<ReadonlyArray<Sized>>;
  readonly space: () => Promise<{ free: number; size: number } | "unknown">;
}

const canvasForm = /^[0-9a-f]{64}$/u;
const nameForm = /^[0-9a-f]{64}\/[0-9a-f]{64}\/[0-9a-f]{32}$/u;

/** An id can have any characters, so only its digest reaches a disk. */
export const hexOf = (id: string): Promise<string> => digestOf(new TextEncoder().encode(id));

export function requireName(name: string): string {
  if (!nameForm.test(name)) {
    throw new Error(`"${name}" is not the name of a stored file`);
  }

  return name;
}

export function requireCanvas(canvas: string): string {
  if (!canvasForm.test(canvas)) {
    throw new Error(`"${canvas}" is not the folder of a canvas`);
  }

  return canvas;
}
