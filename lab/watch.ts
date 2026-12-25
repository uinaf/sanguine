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

  let last = performance.now();

  const looking = setInterval(() => {
    const now = performance.now();

    say("the server stood still for", now - last - looksEveryMs);
    last = now;
  }, looksEveryMs);

  looking.unref();

  return {
    journal: {
      claim: (canvas) => timed("a claim took", () => journal.claim(canvas)),
      commit: (batch) => timed("a save took", () => journal.commit(batch)),
      read: (from, after) => journal.read(from, after),
      find: (from, ids) => journal.find(from, ids),
      renew: (owner) => journal.renew(owner),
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
