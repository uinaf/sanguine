import { CouldNotRun } from "../../../tools/exit.ts";

const headerSize = 8;
const customSection = 0;

/** Everything in a WebAssembly file but its custom sections, which hold names and no code. */
export function codeOf(bytes: Uint8Array): Uint8Array {
  const parts = [bytes.subarray(0, headerSize)];
  let at = headerSize;

  while (at < bytes.length) {
    const start = at;
    const kind = bytes[at];
    let size = 0;
    let shift = 0;

    at += 1;

    while ((bytes[at] ?? 0) > 127) {
      size += ((bytes[at] ?? 0) & 127) * 2 ** shift;
      shift += 7;
      at += 1;
    }

    size += (bytes[at] ?? 0) * 2 ** shift;
    at += 1;
    at += size;

    if (at > bytes.length) {
      throw new CouldNotRun("the WebAssembly file is cut short");
    }

    if (kind !== customSection) {
      parts.push(bytes.subarray(start, at));
    }
  }

  return Buffer.concat(parts);
}
