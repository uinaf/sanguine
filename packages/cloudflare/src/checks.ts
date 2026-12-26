import { type CheckedJournal, checkSnapshot } from "@sanguine.build/checker";
import type { CheckSnapshot } from "@sanguine.build/room";
import { boolean, is, literal, number, object, parse, parseJson, pipe, string } from "valibot";

import { nextCheckMs } from "./budget.ts";
import { onlyOne, openFar } from "./far.ts";
import type { ObjectNamespace, ObjectState } from "./platform.ts";

const key = "check";
const none = "";

const Begun = pipe(
  string(),
  parseJson(),
  object({ tries: number(), at: number(), isTold: boolean() }),
);

type Parts = {
  readonly storage: Pick<ObjectState["storage"], "get" | "put" | "sync">;
  readonly journal: CheckedJournal;
  readonly checkers: ObjectNamespace;
  readonly now: () => number;
  readonly sleep: (ms: number, stopped: AbortSignal) => Promise<void>;
};

const Left = object({ name: literal("AbortError") });

const isLeft = (stopped: AbortSignal): boolean => stopped.aborted && is(Left, stopped.reason);

/**
 * Checks a snapshot with a core in another object (P2). Cloudflare can keep both objects in one memory,
 * so a check can end this object too. That is why it stores first that a check began. After each one
 * without an answer the next waits longer, unless edits wait for it (P11), and the operator hears it once.
 */
export function checkElsewhere({ storage, journal, checkers, now, sleep }: Parts): CheckSnapshot {
  async function read() {
    const text = await storage.get(key);

    return text === undefined || text === none ? undefined : parse(Begun, text);
  }

  async function write(begun?: { tries: number; at: number; isTold: boolean }): Promise<void> {
    await storage.put(key, begun === undefined ? none : JSON.stringify(begun));
    await storage.sync();
  }

  return async (place, name, stopped, isUrgent) => {
    const before = await read();
    const damaged: ReadonlySet<string> = new Set();

    if (before !== undefined) {
      const at = Math.min(before.at, now());
      const tries = isUrgent ? 1 : before.tries;
      const wait = nextCheckMs[Math.min(tries, nextCheckMs.length) - 1] ?? 0;

      if (at !== before.at || !before.isTold) {
        await write({ ...before, at, isTold: true });
      }

      if (!before.isTold) {
        const message = "the last check ended without an answer, maybe with this object";

        return { outcome: { tag: "failed", message }, damaged };
      }

      if (now() - at < wait) {
        return { outcome: { tag: "later" }, damaged };
      }
    }

    const begun = { tries: (before?.tries ?? 0) + 1, at: now(), isTold: before?.isTold ?? false };

    await write(begun);

    const checked = await checkSnapshot({
      ...{ journal, place, name, stopped, sleep },
      openCore: onlyOne(() => openFar(checkers, place.canvas)),
    });

    const { tag } = checked.outcome;

    if (tag !== "failed" && (tag !== "over" || !stopped.aborted || isLeft(stopped))) {
      await write();

      return checked;
    }

    await write({ ...begun, at: now(), isTold: true });

    return begun.isTold ? { outcome: { tag: "later" }, damaged: checked.damaged } : checked;
  };
}
