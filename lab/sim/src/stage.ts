import { createHash, type Hash } from "node:crypto";

import { luckOf } from "./random.ts";
import type { Story } from "./story.ts";
import {
  broken,
  nameOfTrouble,
  tellTrouble,
  type Trouble,
  type What,
  type Where,
} from "./verdict.ts";

/** The only clock, the only source of chance and the only record of a run. */
export type Stage = {
  readonly story: Story;
  readonly now: () => number;
  /** Does something later. Gives a way to take it back. */
  readonly after: (ms: number, what: string, act: () => void) => () => void;
  /** Real work without a clock. Nothing else happens before it is done. */
  readonly wait: (work: Promise<unknown>) => void;
  /** From 0 up to 1, new for each time that a name is used. */
  readonly luck: (name: string) => number;
  /** How long something small takes. */
  readonly delay: (name: string) => number;
  readonly note: (line: string, bytes?: Uint8Array) => void;
  readonly saw: (what: string) => void;
  /** A broken promise. Only the judge says this. The story goes on, so that it hides no other one. */
  readonly fail: (what: What, seen: string, where?: Where) => void;
  /** The story ends without a verdict. */
  readonly stop: (tag: Exclude<Trouble["tag"], "broken">, seen: string) => void;
  /** Like `stop`, but a lenient run goes on, to see which promise breaks. */
  readonly object: (tag: "misused" | "crashed", seen: string) => void;
};

type Event = { at: number; order: number; what: string; act: () => void };

export type Run = {
  readonly stage: Stage;
  /** Each one once, in the order in which they were seen. */
  readonly troubles: () => ReadonlyArray<Trouble>;
  readonly isStopped: () => boolean;
  readonly events: () => number;
  /** How often a lenient run went on. */
  readonly noted: () => number;
  /** Does the next thing. Gives false when nothing is left. */
  readonly step: () => Promise<boolean>;
  readonly calmDown: () => void;
  readonly end: () => { digest: string; lines: ReadonlyArray<string> };
};

const immediate = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

export function newRun(
  story: Story,
  counts: Map<string, number>,
  { keepLines, isLenient }: { readonly keepLines: boolean; readonly isLenient: boolean },
): Run {
  const queue: Array<Event> = [];
  const used = new Map<string, number>();
  const lines: Array<string> = [];
  const digest: Hash = createHash("sha256");
  let work: Array<Promise<unknown>> = [];
  let now = 0;
  let order = 0;
  const troubles = new Map<string, Trouble>();
  let isStopped = false;
  let noted = 0;
  let isCalm = story.calm;

  const note: Stage["note"] = (line, bytes) => {
    const whole = `${now} ${line}\n`;

    digest.update(whole);

    if (bytes !== undefined) {
      digest.update(bytes);
    }

    if (keepLines) {
      lines.push(whole);
    }
  };

  const meet = (next: Trouble) => {
    const name = nameOfTrouble(next);

    if (!isStopped && !troubles.has(name)) {
      troubles.set(name, next);
      note(tellTrouble(next));
    }

    isStopped ||= next.tag !== "broken";
  };

  const luck: Stage["luck"] = (name) => {
    const times = (used.get(name) ?? 0) + 1;

    used.set(name, times);

    return luckOf(story.seed, `${name} ${times}`);
  };

  const after: Stage["after"] = (ms, what, act) => {
    const event = { at: now + Math.max(0, Math.round(ms)), order: (order += 1), what, act };

    const at = queue.findLastIndex(
      (other) => other.at < event.at || (other.at === event.at && other.order < event.order),
    );

    queue.splice(at + 1, 0, event);

    return () => {
      const found = queue.indexOf(event);

      if (found !== -1) {
        queue.splice(found, 1);
      }
    };
  };

  return {
    troubles: () => [...troubles.values()],
    isStopped: () => isStopped,
    events: () => order,
    noted: () => noted,
    calmDown: () => {
      isCalm = true;
    },
    stage: {
      ...{ story, now: () => now, after, luck, note },
      wait: (next) => {
        work.push(next);
      },
      delay: (name) => {
        if (isCalm) {
          return 5;
        }

        const chance = luck(name);

        return chance < 0.9 ? 1 + chance * 40 : (chance - 0.9) * 10_000;
      },
      saw: (what) => {
        counts.set(what, (counts.get(what) ?? 0) + 1);
      },
      fail: (what, seen, where) => {
        meet(broken(what, seen, where));
      },
      stop: (tag, seen) => {
        meet({ tag, seen });
      },
      object: (tag, seen) => {
        if (isLenient) {
          noted += 1;
          note(`${tag}: ${seen}`);
        } else {
          meet({ tag, seen });
        }
      },
    },
    step: async () => {
      const next = queue.shift();

      if (next === undefined) {
        return false;
      }

      now = next.at;
      note(next.what);
      next.act();
      await immediate();

      while (work.length > 0) {
        const all = work;

        work = [];
        await Promise.all(all);
        await immediate();
      }

      return true;
    },
    end: () => ({ digest: digest.digest("hex"), lines }),
  };
}

/** Something that can die. After that, nothing that it waits for ever answers. */
export type Process = { readonly name: string; isAlive: boolean; still?: Still | undefined };

/** The whole process stands still, as in a long pause of its machine. The world around it goes on. */
export type Still = { readonly until: number; readonly timersFirst: boolean };

/** Runs what comes to a process: now, or once it goes on. */
export function whenAwake(
  stage: Stage,
  process: Process,
  kind: "timer" | "news",
  act: () => void,
): void {
  const { still } = process;

  if (still === undefined || !process.isAlive || still.until <= stage.now()) {
    act();

    return;
  }

  const isSecond = (kind === "timer") !== still.timersFirst;

  stage.after(still.until - stage.now() + (isSecond ? 1 : 0), `${process.name} goes on`, () => {
    whenAwake(stage, process, kind, act);
  });
}

export function answerLater<T>(
  stage: Stage,
  process: Process,
  ms: number,
  what: string,
  act: () => Promise<T>,
): Promise<T> {
  return new Promise((resolve, reject) => {
    if (!process.isAlive) {
      return;
    }

    stage.after(ms, `${process.name}: ${what}`, () => {
      if (process.isAlive) {
        stage.wait(
          act().then(
            (value) => {
              whenAwake(stage, process, "news", () => {
                if (process.isAlive) {
                  resolve(value);
                }
              });
            },
            (error: unknown) => {
              whenAwake(stage, process, "news", () => {
                if (process.isAlive) {
                  reject(error);
                }
              });
            },
          ),
        );
      }
    });
  });
}

/** The clock that the loops get. */
export const clockOf = (stage: Stage, process: Process) => ({
  sleep: (ms: number, stopped: AbortSignal): Promise<void> =>
    new Promise((resolve) => {
      if (stopped.aborted) {
        resolve();
      } else if (process.isAlive) {
        const forget = stage.after(ms, `${process.name}: slept ${ms} ms`, () => {
          whenAwake(stage, process, "timer", () => {
            if (process.isAlive) {
              resolve();
            }
          });
        });

        stopped.addEventListener(
          "abort",
          () => {
            forget();
            resolve();
          },
          { once: true },
        );
      }
    }),
});
