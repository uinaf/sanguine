import { decodeEntry } from "./messages.ts";
import type { Edit } from "./messages.ts";

interface Saver {
  readonly digests: ReadonlySet<string>;
  readonly last: number;
}

/**
 * The edits that the log has, although a core has forgotten who saved them. The host finds them there
 * and never asks the core about them (E3). It reads only the log, and no copy of a core.
 *
 * The digest stands for the edit id, and is unique only among the edits of one client. A new edit can
 * have the number of an older one, and then the core decides it.
 */
export class LookUp {
  #position = 0;
  #savers: ReadonlyMap<string, Saver> = new Map();
  readonly #found = new Map<string, Set<string>>();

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
        const { clientId, digest } = kind.value;
        const digests = new Set(this.#savers.get(clientId)?.digests).add(String(digest));
        this.#savers = new Map(this.#savers).set(clientId, { digests, last: this.#position });
      }
    }
  }

  #forget(upTo: number): void {
    const isGone = ({ last }: Saver): boolean => last <= upTo;

    for (const [clientId, saver] of this.#savers) {
      if (isGone(saver)) {
        const found = this.#found.get(clientId) ?? new Set();
        this.#found.set(clientId, new Set([...found, ...saver.digests]));
      }
    }

    this.#savers = new Map([...this.#savers].filter(([, saver]) => !isGone(saver)));
  }

  has({ clientId, digest }: Pick<Edit, "clientId" | "digest">): boolean {
    return this.#found.get(clientId)?.has(String(digest)) ?? false;
  }
}
