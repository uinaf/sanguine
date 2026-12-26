import { decodeEntry } from "./messages.ts";
import type { Edit } from "./messages.ts";

interface Saver {
  readonly numbers: ReadonlySet<number>;
  readonly last: number;
}

/**
 * The edits that the log has, although a core has forgotten who saved them. The host finds them there
 * and never asks the core about them (E3). It reads only the log, and no copy of a core.
 */
export class LookUp {
  #position = 0;
  #savers: ReadonlyMap<string, Saver> = new Map();
  readonly #found = new Map<string, Set<number>>();

  read(log: ReadonlyArray<Uint8Array>): void {
    for (const bytes of log.slice(this.#position)) {
      const entry = decodeEntry(bytes);
      this.#position += 1;

      if (!entry.ok || entry.value.kind.case === "unknown") {
        continue;
      }

      const { kind } = entry.value;

      if (kind.case === "clientsForgotten") {
        this.#forget(kind.value.upTo);
      } else if (kind.case !== "accessEnded") {
        const { clientId, number } = kind.value;
        const numbers = new Set(this.#savers.get(clientId)?.numbers).add(number);
        this.#savers = new Map(this.#savers).set(clientId, { numbers, last: this.#position });
      }
    }
  }

  #forget(upTo: number): void {
    const isGone = ({ last }: Saver): boolean => last <= upTo;

    for (const [clientId, saver] of this.#savers) {
      if (isGone(saver)) {
        const found = this.#found.get(clientId) ?? new Set();
        this.#found.set(clientId, new Set([...found, ...saver.numbers]));
      }
    }

    this.#savers = new Map([...this.#savers].filter(([, saver]) => !isGone(saver)));
  }

  has({ clientId, number }: Pick<Edit, "clientId" | "number">): boolean {
    return this.#found.get(clientId)?.has(number) ?? false;
  }
}
