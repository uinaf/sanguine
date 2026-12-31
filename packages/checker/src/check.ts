import { type CoreInputKind, type CoreOutputKind, Fault } from "@sanguine.build/core";
import { askAway, formatIn } from "@sanguine.build/core/inside";
import type {
  Journal,
  Snapshot,
  SnapshotList,
  SnapshotPlace,
  Snapshots,
} from "@sanguine.build/journal";
import { unpackPart } from "@sanguine.build/proto/v1/pack";

import { attempts } from "./budget.ts";
import { type AwayCore, isLost } from "./lost.ts";

export { type AwayCore, isLost, Lost } from "./lost.ts";

/** The checker only reads. */
export type CheckedJournal = Pick<Journal, "read"> & Pick<Snapshots, "listSnapshots" | "readPart">;

export type Check = {
  journal: CheckedJournal;
  /** With the fence of the owner, so that the check ends when somebody else has the canvas. */
  place: SnapshotPlace;
  name: string;
  openCore: () => AwayCore;
  sleep: (ms: number, stopped: AbortSignal) => Promise<void>;
  stopped: AbortSignal;
};

/**
 * - `good` and `wrong` are verdicts. The owner stores them with `storeVerdict`.
 * - `damaged`: the owner removes the snapshot. This says nothing about the core.
 * - `over`: nobody waits for this check any more.
 * - `failed`: there is no verdict, and the operator has to hear why. The snapshot still waits.
 */
export type Outcome =
  | { tag: "good" }
  | { tag: "wrong"; message: string }
  | { tag: "damaged" }
  | { tag: "over"; why: "stopped" | "restored" | "other_fence" | "gone" }
  | { tag: "failed"; why: Failure; message: string };

/**
 * - `entry`: the core does not take an entry of the log, or the log has an end before the snapshot.
 * - `trap`: the core stopped.
 * - `lost`: the thread took too much memory, gave no answer or ended.
 * - `start`: there is nothing to start from.
 * - `format`: the snapshot has a format that this version does not know.
 * - `journal`: the journal gave no answer.
 */
export type Failure = "entry" | "trap" | "lost" | "start" | "format" | "journal";

export type Checked = {
  outcome: Outcome;
  /** Checked snapshots from which the check wanted to start, and could not (P8). */
  damaged: ReadonlySet<string>;
};

const snapshotFormat = 2;

class Ended extends Error {
  override readonly name = "Ended";
  readonly outcome: Outcome;
  readonly isWorthAnother: boolean;

  constructor(outcome: Outcome, isWorthAnother = false) {
    super(outcome.tag);
    this.outcome = outcome;
    this.isWorthAnother = isWorthAnother;
  }
}

const isEnded = (error: unknown): error is Ended => Error.isError(error) && error.name === "Ended";

const failed = (why: Failure, message: string, isWorthAnother = false): Ended =>
  new Ended({ tag: "failed", why, message }, isWorthAnother);

const elsewhere = ({ tag }: { tag: "restored" | "other_fence" }): Ended =>
  new Ended({ tag: "over", why: tag });

async function answered<Said>({ stopped }: Check, ask: () => Promise<Said>): Promise<Said> {
  stopped.throwIfAborted();

  try {
    return await ask();
  } catch (error) {
    throw failed("journal", String(error), true);
  }
}

async function tell(check: Check, core: AwayCore, input: CoreInputKind): Promise<CoreOutputKind> {
  check.stopped.throwIfAborted();

  try {
    return await askAway(core, input);
  } catch (error) {
    throw isLost(error) && error.why !== "trap"
      ? failed("lost", error.message, true)
      : failed("trap", String(error), true);
  }
}

const describe = (output: CoreOutputKind): string =>
  output.case === "fault" ? `fault ${output.value}` : output.case;

async function partOf(
  check: Check,
  { name }: Snapshot,
  number: number,
): Promise<Uint8Array | "damaged" | "gone" | "badly packed"> {
  const { journal, place } = check;
  const reading = await answered(check, () => journal.readPart(place, name, number));

  if (reading.tag === "restored" || reading.tag === "other_fence") {
    throw elsewhere(reading);
  }

  if (reading.tag !== "part") {
    return reading.tag;
  }

  const unpacked = await unpackPart(reading.bytes);

  if (!unpacked.ok) {
    return "badly packed";
  }

  const format = formatIn(unpacked.bytes);

  if (format !== undefined && format !== snapshotFormat) {
    throw failed(
      "format",
      `The snapshot "${name}" has format ${format}. This version needs format ${snapshotFormat}.`,
    );
  }

  return unpacked.bytes;
}

async function opensFrom(check: Check, core: AwayCore, start: Snapshot): Promise<boolean> {
  for (let number = 0; number < start.parts; number += 1) {
    const part = await partOf(check, start, number);

    if (part === "gone") {
      throw failed("start", `the snapshot "${start.name}" went away during the check`, true);
    }

    if (part === "damaged" || part === "badly packed") {
      return false;
    }

    const output = await tell(check, core, { case: "loadPart", value: { part } });

    if (output.case !== "done") {
      const what = `the core does not open from the checked snapshot "${start.name}"`;

      throw failed("start", `${what}: ${describe(output)}`);
    }
  }

  return true;
}

async function replay(
  check: Check,
  core: AwayCore,
  { from, to }: { from: number; to: number },
): Promise<void> {
  const { journal, place } = check;
  let after = from;

  while (after < to) {
    const reading = await answered(check, () => journal.read({ ...place, log: "" }, after));

    if (reading.tag === "restored" || reading.tag === "other_fence") {
      throw elsewhere(reading);
    }

    if (reading.tag === "starts_at") {
      throw failed("start", `the log starts at ${reading.position} now`, true);
    }

    const entries = reading.entries.slice(0, to - after).map(({ entry }) => entry);

    if (entries.length === 0) {
      throw failed("entry", `the log ends at ${after}, before the snapshot at ${to}`);
    }

    const output = await tell(check, core, { case: "load", value: { after, entries } });

    if (output.case !== "done") {
      throw failed("entry", `the core does not take the log after ${after}: ${describe(output)}`);
    }

    after += entries.length;
  }
}

const wrong = (message: string): Outcome => ({ tag: "wrong", message });

async function compare(check: Check, core: AwayCore, snapshot: Snapshot): Promise<Outcome> {
  for (let number = 0; number < snapshot.parts; number += 1) {
    const part = await partOf(check, snapshot, number);

    if (part === "gone") {
      return { tag: "over", why: "gone" };
    }

    if (part === "damaged") {
      return { tag: "damaged" };
    }

    if (part === "badly packed") {
      return wrong(`part ${number} does not unpack, or has more than 256 KiB`);
    }

    const output = await tell(check, core, { case: "comparePart", value: { part } });

    if (output.case === "fault" && output.value === Fault.badPart) {
      return wrong(`the core cannot read part ${number}`);
    }

    if (output.case === "fault" && output.value === Fault.readInterrupted) {
      return wrong(`part ${number} has the number of another part`);
    }

    if (output.case !== "compared") {
      throw failed("trap", `the core gave ${describe(output)} for part ${number}`);
    }

    if (!output.value.equal) {
      return wrong(`part ${number} is not what the log gives`);
    }

    if (output.value.more !== number + 1 < snapshot.parts) {
      return wrong(`part ${number} is not the last one, or others follow the last one`);
    }
  }

  return { tag: "good" };
}

const listOf = async (check: Check): Promise<SnapshotList> =>
  answered(check, () => check.journal.listSnapshots(check.place));

async function checkOnce(check: Check, damaged: Set<string>): Promise<Outcome> {
  const list = await listOf(check);

  if (list.tag !== "snapshots") {
    throw elsewhere(list);
  }

  const snapshot = list.snapshots.find(({ name }) => name === check.name);

  if (snapshot?.state !== "stored") {
    return { tag: "over", why: "gone" };
  }

  const starts: Array<Snapshot | undefined> = list.snapshots.filter(
    ({ name, state, position }) =>
      state === "checked" &&
      position <= snapshot.position &&
      position + 1 >= list.start &&
      !damaged.has(name),
  );

  if (list.start === 1) {
    starts.push(undefined);
  }

  for (const start of starts) {
    check.stopped.throwIfAborted();

    await using core = check.openCore();

    const letGo = () => {
      void core[Symbol.asyncDispose]();
    };

    check.stopped.addEventListener("abort", letGo, { once: true });

    try {
      if (start !== undefined && !(await opensFrom(check, core, start))) {
        damaged.add(start.name);
        continue;
      }

      await replay(check, core, { from: start?.position ?? 0, to: snapshot.position });

      return await compare(check, core, snapshot);
    } finally {
      check.stopped.removeEventListener("abort", letGo);
    }
  }

  throw failed(
    "start",
    `No checked snapshot before "${check.name}" is whole, and the log starts at ${list.start}.`,
  );
}

async function attempt(check: Check, damaged: Set<string>): Promise<Outcome> {
  for (let count = 1; ; count += 1) {
    try {
      return await checkOnce(check, damaged);
    } catch (error) {
      if (!isEnded(error)) {
        throw error;
      }

      if (!error.isWorthAnother || count === attempts.most) {
        return error.outcome;
      }
    }

    check.stopped.throwIfAborted();
    await check.sleep(attempts.betweenMs, check.stopped);
  }
}

/**
 * Compares a snapshot with what the log gives, in a core of its own (P2). It holds one page of the log
 * or one part at a time, and never writes. Give it one snapshot at a time: each check needs the memory
 * of a second core. A stop ends it at once, also while the journal gives no answer.
 */
export async function checkSnapshot(check: Check): Promise<Checked> {
  const damaged = new Set<string>();
  const stop = Promise.withResolvers<Outcome>();

  const onStop = () => {
    stop.resolve({ tag: "over", why: "stopped" });
  };

  if (check.stopped.aborted) {
    onStop();
  }

  check.stopped.addEventListener("abort", onStop, { once: true });

  try {
    const outcome = await Promise.race([stop.promise, attempt(check, damaged)]);

    return { outcome, damaged: new Set(damaged) };
  } finally {
    check.stopped.removeEventListener("abort", onStop);
  }
}
