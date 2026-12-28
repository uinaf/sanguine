import { ask, type Core, type CoreInputKind, type CoreOutputKind } from "@sanguine.build/core";
import type {
  Owner,
  Snapshot,
  SnapshotList,
  SnapshotPlace,
  Snapshots,
} from "@sanguine.build/journal";
import { packPart, type Unpacked, unpackPart } from "@sanguine.build/proto/v1/pack";

import { snapshots as budget, rate } from "./budget.ts";
import type { Clock } from "./clock.ts";
import { answerTo, pauseAfter } from "./commit.ts";
import type { Gaps } from "./gaps.ts";
import type { Log } from "./log.ts";
import type { Place } from "./place.ts";
import { Broken } from "./sending.ts";

type Pause = { readonly at: number; readonly ms: number };

/**
 * What a check found. `over`, `failed` and `later` are no verdict, and the snapshot still waits. With
 * `later` the host does not check now, and the operator has heard why.
 */
export type Finding =
  | { readonly tag: "good" }
  | { readonly tag: "wrong"; readonly message: string }
  | { readonly tag: "damaged" }
  | { readonly tag: "over"; readonly why: string }
  | { readonly tag: "failed"; readonly message: string; readonly pause?: Pause }
  | { readonly tag: "later"; readonly pause?: Pause };

/**
 * Compares a snapshot with what the log gives, in another core (P2). `damaged` has the names of
 * checked snapshots from which it could not start. The room stores what follows from both. With
 * `isUrgent` edits wait for the verdict (P11), so a host does not put it off for more than a minute.
 */
export type CheckSnapshot = (
  place: SnapshotPlace,
  name: string,
  stopped: AbortSignal,
  isUrgent: boolean,
) => Promise<{ readonly outcome: Finding; readonly damaged: ReadonlySet<string> }>;

/** Packs with gzip, and unpacks at most 256 KiB. */
export type Packer = {
  readonly pack: (part: Uint8Array) => Promise<Uint8Array>;
  readonly unpack: (packed: Uint8Array) => Promise<Unpacked>;
};

/** How much the log grows before the next snapshot (P1). */
export type Growth = {
  readonly leastBytes: number;
  /** For each part of the newest checked snapshot. */
  readonly partBytes: number;
};

export type SnapshotHost = {
  readonly journal: Snapshots;
  readonly check: CheckSnapshot;
  /** Without it, the room packs with the streams of the web. */
  readonly packer?: Packer;
  /** Without a number here, the room takes its own. */
  readonly growth?: Partial<Growth>;
};

export const usualPacker: Packer = { pack: packPart, unpack: unpackPart };

type Parts = {
  readonly host: SnapshotHost;
  readonly owner: Owner;
  readonly core: Core;
  readonly log: Log;
  readonly damaged: ReadonlySet<string>;
  readonly gaps: Gaps;
  readonly place: Place;
  readonly clock: Clock;
  readonly newId: () => string;
  readonly stopped: AbortSignal;
  readonly report: (error: Error) => void;
  readonly stepDown: () => void;
  readonly restored: () => void;
  readonly trapped: (cause: unknown) => void;
  readonly isUrgent: () => boolean;
  readonly checked: (position: number) => void;
};

export type Keeper = {
  /** Entries came into the log. */
  readonly grow: (entries: ReadonlyArray<Uint8Array>) => void;
  /** Begins, or tries again, if there is something to do and no pause. */
  readonly goOn: () => void;
  readonly pauseLeft: () => number;
  /** The core keeps the old form of what an edit changes now. */
  readonly isTaking: () => boolean;
  /** A snapshot is taken, checked or removed, or waits for its turn. */
  readonly isAtWork: () => boolean;
};

type Said = { readonly tag: string };

type Elsewhere = { readonly tag: "fenced" | "restored" | "other_fence" };

type Open = { readonly tag: "failed" | "unknown" };

const meansLost = (tag: string): boolean =>
  tag === "fenced" || tag === "restored" || tag === "other_fence";

const isElsewhere = ({ tag }: Said): boolean => meansLost(tag);

const isFinal = <Answer extends Said>(
  answer: Answer,
): answer is Exclude<Answer, Elsewhere | Open> =>
  !isElsewhere(answer) && answer.tag !== "failed" && answer.tag !== "unknown";

class ClaimLost extends Error {
  override readonly name = "ClaimLost";
}

class Failed extends Error {
  override readonly name = "Failed";
  readonly kind: string;

  readonly pause: Pause | undefined;

  constructor(kind: string, message: string, pause?: Pause) {
    super(message);
    this.kind = kind;
    this.pause = pause;
  }
}

const twoWrong = "two wrong";
const later = "later";

const isFailed = (error: Error): error is Failed => error.name === "Failed";

async function untilStopped<Result>(work: Promise<Result>, signal: AbortSignal): Promise<Result> {
  const { promise, reject } = Promise.withResolvers<never>();

  const stop = () => {
    reject(signal.reason);
  };

  signal.addEventListener("abort", stop, { once: true });

  try {
    return await Promise.race([work, promise]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

const sizeOf = (entries: ReadonlyArray<Uint8Array>): number =>
  entries.reduce((size, { length }) => size + length, 0);

/**
 * Takes the snapshots of one canvas (P1, P2, P7, P8), one step after the other. Each round reads from
 * the journal what is there and does what comes next, so it does not matter who began it, or where a
 * server stopped. It begins only after a group was stored, so an opening and a quiet room cost nothing.
 */
export function keepSnapshots(parts: Parts): Keeper {
  const { host, owner, core, log, gaps, place, clock, stopped, report } = parts;
  const { journal, check, packer = usualPacker } = host;
  const { leastBytes, partBytes } = { ...budget, ...host.growth };
  const { canvas, history, fence } = owner;
  const told = new Set<string>();

  let damaged = parts.damaged;
  let grown = log.bytesAfter(0);
  let needed = damaged.size > 0 ? 0 : leastBytes;
  let isRunning = false;
  let pause: Pause | undefined;
  let isTaking = false;
  let failures = 0;

  const isDue = (): boolean => grown >= needed || parts.isUrgent();

  const tellOnce = (kind: string, error: Error): void => {
    if (!told.has(kind)) {
      told.add(kind);
      report(error);
    }
  };

  function askCore(kind: CoreInputKind): CoreOutputKind {
    try {
      return ask(core, kind);
    } catch (cause) {
      isTaking = false;
      parts.trapped(cause);
      throw cause;
    }
  }

  async function within<Result>(
    ms: number,
    what: string,
    work: (signal: AbortSignal) => Promise<Result>,
  ): Promise<Result> {
    const late = new AbortController();
    const done = new AbortController();

    const end = async (): Promise<void> => {
      await clock.sleep(ms, AbortSignal.any([stopped, done.signal]));
      late.abort(new Failed(what, `${what} took longer than ${ms / 1000} seconds`));
    };

    void end();

    try {
      return await work(AbortSignal.any([stopped, late.signal]));
    } finally {
      done.abort();
    }
  }

  async function tell<Answer extends Said>(
    step: () => Promise<Answer>,
    signal: AbortSignal,
  ): Promise<Exclude<Answer, Elsewhere | Open>> {
    for (let attempt = 1; ; attempt += 1) {
      const answer = await gaps.run(() => answerTo(step, clock, signal), signal);

      signal.throwIfAborted();

      if (answer !== undefined && isElsewhere(answer)) {
        throw new ClaimLost(answer.tag);
      }

      if (answer !== undefined && isFinal(answer)) {
        return answer;
      }

      await pauseAfter(attempt, clock, signal);
      signal.throwIfAborted();
    }
  }

  async function mustDo(
    what: string,
    step: () => ReturnType<Snapshots["beginSnapshot"]>,
    signal: AbortSignal,
  ): Promise<void> {
    const { tag } = await tell(step, signal);

    if (tag === "not_now") {
      await listed(signal);

      throw new Failed(what, `the journal refused this step of a snapshot: ${what}`);
    }
  }

  function readPart(part: number): { readonly bytes: Uint8Array; readonly more: boolean } {
    const output = askCore({ case: "snapshot", value: { part } });

    if (output.case !== "part") {
      throw new Failed("part", `the core gave ${output.case} and no part ${part} of a snapshot`);
    }

    isTaking = output.value.more;

    return { bytes: output.value.part, more: output.value.more };
  }

  async function take(signal: AbortSignal): Promise<void> {
    const name = parts.newId();

    try {
      const first = await gaps.run(() => ({ part: readPart(0), position: log.head() }), signal);
      let { part } = first;
      let number = 0;

      await mustDo("begin", () => journal.beginSnapshot(owner, name, first.position), signal);

      for (;;) {
        const { more } = part;
        const written = { canvas, name, number, bytes: await packer.pack(part.bytes) };

        signal.throwIfAborted();

        await mustDo("write", () => journal.writePart(written), signal);
        number += 1;

        if (!more) {
          break;
        }

        const next = number;

        part = await gaps.run(() => readPart(next), signal);
      }

      await mustDo("publish", () => journal.publishSnapshot(owner, name, number), signal);
    } finally {
      if (isTaking && !stopped.aborted) {
        isTaking = false;
        askCore({ case: "stopSnapshot", value: {} });
      }
    }
  }

  async function deleteLeftovers(signal: AbortSignal): Promise<void> {
    let isMore = true;

    while (isMore) {
      const { tag } = await tell(() => journal.deleteLeftover(canvas), signal);

      isMore = tag === "deleted";
    }
  }

  async function removeDamaged(name: string, signal: AbortSignal): Promise<void> {
    tellOnce(`damaged ${name}`, new Broken(`the snapshot "${name}" is damaged (P8)`));
    await tell(() => journal.removeSnapshot(owner, name, "damaged"), signal);
  }

  function lostNewest(checked: ReadonlyArray<Snapshot>, lost: ReadonlySet<string>): void {
    const [newest] = checked;

    if (newest !== undefined && lost.has(newest.name)) {
      parts.checked(checked.find((each) => !lost.has(each.name))?.position ?? 0);
    }
  }

  async function settle(
    { name, position }: Snapshot,
    checked: ReadonlyArray<Snapshot>,
  ): Promise<void> {
    const { outcome, damaged } = await within(budget.checkMs, "the check of a snapshot", (signal) =>
      untilStopped(check({ canvas, history, fence }, name, signal, parts.isUrgent()), signal),
    );

    stopped.throwIfAborted();

    if (outcome.tag === "over" && meansLost(outcome.why)) {
      throw new ClaimLost(outcome.why);
    }

    lostNewest(checked, damaged);
    await within(budget.takeMs, "the verdict on a snapshot", async (signal) => {
      if (outcome.tag === "good" || outcome.tag === "wrong") {
        const isGood = outcome.tag === "good";

        await mustDo("verdict", () => journal.storeVerdict(owner, name, isGood), signal);
      }

      for (const each of outcome.tag === "damaged" ? [name, ...damaged] : damaged) {
        await removeDamaged(each, signal);
      }

      await deleteLeftovers(signal);
    });

    switch (outcome.tag) {
      case "good":
        failures = 0;
        pause = undefined;
        told.clear();
        parts.checked(position);
        break;
      case "wrong":
        report(new Broken(`the snapshot "${name}" is wrong: ${outcome.message}`));
        break;
      case "damaged":
        throw new Failed("damaged", `the new snapshot "${name}" was damaged, and is gone`);
      case "over":
        throw new Failed(
          "check",
          `the check of a snapshot ended without a verdict: ${outcome.why}`,
        );
      case "later":
        throw new Failed(later, "the host checks later", outcome.pause);
      case "failed":
        throw new Failed(
          "check",
          `a snapshot cannot be checked: ${outcome.message}`,
          outcome.pause,
        );
    }
  }

  async function isWhole({ name, parts: count }: Snapshot, signal: AbortSignal): Promise<boolean> {
    for (let number = 0; number < count; number += 1) {
      const { tag } = await tell(
        () => journal.readPart({ canvas, history, fence }, name, number),
        signal,
      );

      if (tag !== "part") {
        return false;
      }
    }

    return true;
  }

  async function replace(
    oldest: Snapshot,
    newer: ReadonlyArray<Snapshot>,
    signal: AbortSignal,
  ): Promise<void> {
    for (const each of newer) {
      if (!(await isWhole(each, signal))) {
        lostNewest(newer, new Set([each.name]));
        await removeDamaged(each.name, signal);

        return;
      }
    }

    await mustDo("replace", () => journal.removeSnapshot(owner, oldest.name, "replaced"), signal);
    await deleteLeftovers(signal);
  }

  const listed = (signal: AbortSignal): Promise<Extract<SnapshotList, { tag: "snapshots" }>> =>
    tell(() => journal.listSnapshots({ canvas, history, fence }), signal);

  async function round(): Promise<void> {
    if (damaged.size > 0) {
      await within(budget.takeMs, "the removal of a snapshot", async (signal) => {
        for (const name of damaged) {
          await tell(() => journal.removeSnapshot(owner, name, "damaged"), signal);
        }
      });
      damaged = new Set();
    }

    const { snapshots } = await within(budget.takeMs, "the list of snapshots", listed);
    const unchecked = snapshots.find(({ state }) => state === "stored");
    const wrong = snapshots.filter(({ state }) => state === "wrong");
    const checked = snapshots.filter(({ state }) => state === "checked");
    const oldest = checked[2] === undefined ? undefined : checked.at(-1);
    const [newest] = checked;

    if (unchecked !== undefined) {
      await settle(unchecked, checked);
    } else if (oldest !== undefined) {
      await within(budget.takeMs, "the removal of a snapshot", (signal) =>
        replace(oldest, checked.slice(0, 2), signal),
      );
    } else {
      grown = log.bytesAfter(newest?.position ?? 0);
      needed = Math.max(leastBytes, (newest?.parts ?? 0) * partBytes);

      if (isDue() && wrong.length > 1) {
        const names = wrong.map(({ name }) => `"${name}"`).join(" and ");

        throw new Failed(
          twoWrong,
          `the snapshots ${names} are wrong, so the canvas gets no more until you allow it (P2). Keep a copy of them, then call allowSnapshots(${JSON.stringify({ canvas, history })}, ${JSON.stringify(wrong.map(({ name }) => name))}) of the journal`,
        );
      }

      if (isDue()) {
        await within(budget.takeMs, "a snapshot", take);
      }
    }
  }

  const pauseLeft = (): number => {
    if (pause === undefined) {
      return 0;
    }

    const passed = clock.now() - pause.at;
    const ms = parts.isUrgent() ? Math.min(budget.pauseMs, pause.ms) : pause.ms;

    return passed < 0 ? 0 : Math.max(0, ms - passed);
  };

  function fail(error: Error): void {
    if (isFailed(error) && error.kind === later) {
      failures = Math.max(failures, 1);
    } else {
      tellOnce(
        isFailed(error) ? error.kind : error.message,
        new Broken(`the canvas gets no snapshot for now: ${error.message}`, { cause: error }),
      );
      failures = isFailed(error) && error.kind === twoWrong ? 1 : failures + 1;
    }

    pause =
      isFailed(error) && error.pause !== undefined
        ? error.pause
        : {
            at: clock.now(),
            ms: Math.min(budget.pauseMs * 2 ** Math.min(failures - 1, 16), budget.longestPauseMs),
          };
  }

  async function oneRound(): Promise<Error | undefined> {
    const letGo = await place.take(stopped);

    try {
      if (letGo !== undefined) {
        await round();
      }

      return undefined;
    } catch (error) {
      return Error.isError(error) ? error : new Error(String(error));
    } finally {
      letGo?.();
    }
  }

  async function run(): Promise<void> {
    isRunning = true;

    while (isDue() && pauseLeft() === 0) {
      const error = await oneRound();

      if (stopped.aborted) {
        return;
      }

      if (error?.name === "ClaimLost") {
        if (error.message === "restored") {
          parts.restored();
        }

        parts.stepDown();

        return;
      }

      if (error !== undefined) {
        fail(error);
        const left = pauseLeft();

        if (parts.isUrgent() && left > 0 && left < rate.tellMs) {
          await clock.sleep(left, stopped);

          if (stopped.aborted) {
            return;
          }
        }
      }
    }

    isRunning = false;
  }

  function goOn(): void {
    if (isDue() && !isRunning && pauseLeft() === 0) {
      void run();
    }
  }

  return {
    goOn,
    pauseLeft,
    isTaking: () => isTaking,
    isAtWork: () => isRunning,
    grow: (entries) => {
      grown += sizeOf(entries);
      goOn();
    },
  };
}
