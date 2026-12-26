import { appendFileSync } from "node:fs";

import { looksEveryMs, slowMs } from "./budget.ts";
import type { Storage } from "./storage.ts";

export const watchFile = "slow.txt";

/**
 * Writes down each save and each standstill of this process that took longer than `slowMs`, with the
 * time when it ended. SQLite works in this process, so a slow disk gives both. A standstill alone has
 * another reason.
 */
export function watchStorage(file: string, { journal, clients, close }: Storage): Storage {
  const say = (what: string, tookMs: number): void => {
    if (tookMs < slowMs) {
      return;
    }

    try {
      appendFileSync(file, `${Date.now()} ${what} ${Math.round(tookMs)} ms\n`);
    } catch (error) {
      console.error(error);
    }
  };

  async function timed<Done>(what: string, save: () => Promise<Done>): Promise<Done> {
    const started = performance.now();

    try {
      return await save();
    } finally {
      say(what, performance.now() - started);
    }
  }

  const ofSnapshot = <Done>(save: () => Promise<Done>): Promise<Done> =>
    timed("a write of a snapshot took", save);

  let last = performance.now();

  const looking = setInterval(() => {
    const now = performance.now();

    say("the server stood still for", now - last - looksEveryMs);
    last = now;
  }, looksEveryMs);

  looking.unref();

  return {
    journal: {
      ...journal,
      claim: (...given) => timed("a claim took", () => journal.claim(...given)),
      extend: (...given) => timed("an extension of claims took", () => journal.extend(...given)),
      giveBack: (...given) => timed("giving a canvas back took", () => journal.giveBack(...given)),
      commit: (...given) => timed("a save took", () => journal.commit(...given)),
      beginSnapshot: (...given) => ofSnapshot(() => journal.beginSnapshot(...given)),
      writePart: (...given) => ofSnapshot(() => journal.writePart(...given)),
      publishSnapshot: (...given) => ofSnapshot(() => journal.publishSnapshot(...given)),
      storeVerdict: (...given) => ofSnapshot(() => journal.storeVerdict(...given)),
      removeSnapshot: (...given) => ofSnapshot(() => journal.removeSnapshot(...given)),
      deleteLeftover: (...given) => ofSnapshot(() => journal.deleteLeftover(...given)),
    },
    clients: {
      knows: (canvas, client, sender) => clients.knows(canvas, client, sender),
      remember: (canvas, client, sender) =>
        timed("a save of a client id took", () => clients.remember(canvas, client, sender)),
    },
    close: () => {
      clearInterval(looking);
      close();
    },
  };
}
