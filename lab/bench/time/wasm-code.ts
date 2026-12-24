import { CouldNotRun } from "../../../tools/exit.ts";

const headerSize = 8;
const customSection = 0;

const functionNames = 1;

class Parts {
  at: number;
  readonly bytes: Uint8Array;

  constructor(bytes: Uint8Array, at = 0) {
    this.bytes = bytes;
    this.at = at;
  }

  isAtEnd(): boolean {
    return this.at >= this.bytes.length;
  }

  number(): number {
    let value = 0;
    let scale = 1;
    let byte = 128;

    while (byte > 127) {
      byte = this.take(1)[0] ?? 0;
      value += (byte & 127) * scale;
      scale *= 128;
    }

    return value;
  }

  take(size: number): Uint8Array {
    const part = this.bytes.subarray(this.at, this.at + size);

    if (part.length !== size) {
      throw new CouldNotRun("the WebAssembly file is cut short");
    }

    this.at += size;

    return part;
  }
}

/** Everything in a WebAssembly file but its custom sections, which hold names and no code. */
export function codeOf(bytes: Uint8Array): Uint8Array {
  const kept = [bytes.subarray(0, headerSize)];
  const file = new Parts(bytes, headerSize);

  while (!file.isAtEnd()) {
    const start = file.at;
    const [kind] = file.take(1);

    file.take(file.number());

    if (kind !== customSection) {
      kept.push(bytes.subarray(start, file.at));
    }
  }

  return Buffer.concat(kept);
}

/** The names of all functions that a WebAssembly module has in its section for names. */
export function namesOf(module: WebAssembly.Module): ReadonlyArray<string> {
  const found: Array<string> = [];

  for (const section of WebAssembly.Module.customSections(module, "name")) {
    const parts = new Parts(new Uint8Array(section));

    while (!parts.isAtEnd()) {
      const [kind] = parts.take(1);
      const list = new Parts(parts.take(parts.number()));

      for (let left = kind === functionNames ? list.number() : 0; left > 0; left -= 1) {
        list.number();
        found.push(Buffer.from(list.take(list.number())).toString("utf8"));
      }
    }
  }

  return found;
}
