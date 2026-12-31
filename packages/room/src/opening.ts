import { ask, type Core } from "@sanguine.build/core";
import { formatIn } from "@sanguine.build/core/inside";
import type { Claim, Journal, Snapshot, SnapshotPlace } from "@sanguine.build/journal";
import { decodeSnapshotPart } from "@sanguine.build/proto/v1";

import { openingAnswerMs, openingFailureAfterMs, openingTries } from "./budget.ts";
import { type Clock, deadline, later } from "./clock.ts";
import { type Ends, noteEnds, readEnds, type Requests, retryLookup } from "./ends.ts";
import { explainFormat } from "./format.ts";
import { inPieces, type Replay } from "./groups.ts";
import { addSaved, type Log, newLog, type SavedEdits } from "./log.ts";
import { Broken } from "./sending.ts";
import { type SnapshotHost, usualPacker } from "./snapshots.ts";

const snapshotFormat = 2;

export type Opened = {
  readonly core: Core;
  readonly log: Log;
  /** The last entry, also when the snapshot has it already. */
  readonly newest: Uint8Array | undefined;
  /** Checked snapshots that the room could not use. The operator has heard of them. */
  readonly damaged: ReadonlySet<string>;
  /** The head in the journal, when an entry before it stops the core. Then nobody can save (R4). */
  readonly unreadUpTo: number | undefined;
  /** Includes the snapshot, replay and any unread tail (R4). */
  readonly ends: Ends;
  readonly requests: Requests;
};

type From = {
  readonly canvas: string;
  readonly claim: Pick<Claim, "history" | "fence">;
  readonly claimedHead: number;
  readonly core: Core;
  readonly openCore: () => Promise<Core>;
  readonly journal: Pick<Journal, "read">;
  readonly snapshots: SnapshotHost | undefined;
  readonly clock: Clock;
  readonly keptLogBytes: number;
  readonly report: (error: Error) => void;
  readonly restored: () => void;
};

class Elsewhere extends Error {
  override readonly name = "Elsewhere";
}

async function answered<Answer>(
  clock: Clock,
  answer: Promise<Answer>,
  why?: () => ErrorOptions | undefined,
): Promise<Answer> {
  const limit = deadline(clock, openingAnswerMs, "the journal", why);

  try {
    return await limit.answer(answer);
  } finally {
    limit.stop();
  }
}

function watchLateFailures(clock: Clock) {
  let isMostlyOver = false;
  let last: ErrorOptions | undefined;

  const stop = later(clock, openingFailureAfterMs, () => {
    isMostlyOver = true;
  });

  return {
    stop,
    why: () => last,
    failed: (cause: unknown) => {
      last = isMostlyOver ? { cause } : undefined;
    },
  };
}

type Start = {
  readonly core: Core;
  readonly position: number;
  readonly saved: SavedEdits;
  readonly ends: Ends;
  readonly again: () => Promise<Core>;
};

type Loaded =
  | { readonly tag: "loaded"; readonly saved: SavedEdits; readonly ends: Ends }
  | { readonly tag: "damaged" | "gone" | "other_format" }
  | { readonly tag: "trapped"; readonly cause: unknown };

async function load(
  core: Core,
  { journal, packer = usualPacker }: SnapshotHost,
  place: SnapshotPlace,
  { name, parts, position }: Snapshot,
  clock: Clock,
): Promise<Loaded> {
  const saved: SavedEdits = new Map();
  const ends: Ends = new Map();

  for (let number = 0; number < parts; number += 1) {
    const reading = await answered(clock, journal.readPart(place, name, number));

    if (reading.tag === "other_fence" || reading.tag === "restored") {
      throw new Elsewhere(reading.tag);
    }

    if (reading.tag !== "part") {
      return { tag: reading.tag };
    }

    const plain = await packer.unpack(reading.bytes);

    if (!plain.ok) {
      return { tag: "damaged" };
    }

    const format = formatIn(plain.bytes);

    if (format !== undefined && format !== snapshotFormat) {
      return { tag: "other_format" };
    }

    const part = decodeSnapshotPart(plain.bytes);

    if (!part.ok || part.value.position !== position || part.value.more !== number + 1 < parts) {
      return { tag: "damaged" };
    }

    try {
      if (ask(core, { case: "loadPart", value: { part: plain.bytes } }).case !== "done") {
        return { tag: "damaged" };
      }
    } catch (cause) {
      return { tag: "trapped", cause };
    }

    addSaved(saved, part.value);

    for (const end of part.value.ends) {
      ends.set(end.personId, end.position);
    }
  }

  return { tag: "loaded", saved, ends };
}

async function findStart(
  { core: first, openCore, snapshots, clock, report, ...from }: From,
  damaged: Set<string>,
): Promise<Start> {
  const { canvas, claim } = from;
  const place = { canvas, ...claim };
  const passed = new Set<string>();
  let core: Core | undefined = first;

  for (let gone = 0; snapshots !== undefined && gone < openingTries;) {
    const list = await answered(clock, snapshots.journal.listSnapshots(place));

    if (list.tag === "other_fence" || list.tag === "restored") {
      throw new Elsewhere(list.tag);
    }

    const snapshot = list.snapshots.find(
      ({ name, state, position }) =>
        state === "checked" && position >= list.start && !passed.has(name),
    );

    if (snapshot === undefined) {
      if (list.start > 1) {
        throw new Broken(
          `the canvas "${canvas}" has no snapshot that this server can use, and its log starts at ${list.start} (P8)`,
        );
      }

      break;
    }

    const { name, position } = snapshot;

    core ??= await openCore();

    const loaded = await load(core, snapshots, place, snapshot, clock);

    if (loaded.tag === "loaded") {
      const again = async (): Promise<Core> => {
        const other = await openCore();
        const { tag } = await load(other, snapshots, place, snapshot, clock);

        if (tag !== "loaded") {
          throw new Broken(`the snapshot "${name}" does not load a second time: ${tag}`);
        }

        return other;
      };

      return { core, position, saved: loaded.saved, ends: loaded.ends, again };
    }

    core = undefined;

    if (loaded.tag === "gone") {
      gone += 1;
      continue;
    }

    passed.add(name);

    if (loaded.tag === "damaged") {
      damaged.add(name);
      report(new Broken(`the snapshot "${name}" is damaged (P8)`));
    } else if (loaded.tag === "trapped") {
      report(new Broken(`a core stopped at the snapshot "${name}"`, { cause: loaded.cause }));
    }
  }

  return {
    core: core ?? (await openCore()),
    position: 0,
    saved: new Map(),
    ends: new Map(),
    again: openCore,
  };
}

function feed(
  core: Core,
  canvas: string,
  after: number,
  entries: ReadonlyArray<Uint8Array>,
  replay?: Replay,
): number {
  let loaded = 0;

  for (const value of inPieces(after, entries, replay)) {
    if (ask(core, { case: "load", value }).case !== "done") {
      throw new Broken(`the core does not take the log of "${canvas}" after ${value.after}`);
    }

    loaded += value.entries.length;
  }

  return loaded;
}

function trapIn(act: () => void): Error | undefined {
  try {
    act();

    return undefined;
  } catch (error) {
    if (Error.isError(error) && error.name === "CoreTrapped") {
      return error;
    }

    throw error;
  }
}

function findTrap(
  core: Core,
  canvas: string,
  after: number,
  entries: ReadonlyArray<Uint8Array>,
): number | undefined {
  for (const [index, entry] of entries.entries()) {
    const trap = trapIn(() => {
      feed(core, canvas, after + index, [entry]);
    });

    if (trap !== undefined) {
      return index;
    }
  }

  return undefined;
}

/**
 * Loads the newest snapshot that can be used and the entries after it into a core. Gives nothing when
 * another server has the canvas, or it was restored since the claim (J10).
 */
export async function openCanvas(from: From): Promise<Opened | undefined> {
  const { canvas, claim, journal, clock, report } = from;
  const damaged = new Set<string>();
  const { signal } = new AbortController();

  let minimum = from.claimedHead;

  const readPage = async (after: number) => {
    const over = new AbortController();
    const failures = watchLateFailures(clock);

    const read = retryLookup(
      clock,
      over.signal,
      () => journal.read({ canvas, log: "", ...claim }, after),
      (page) => page.tag === "entries" && page.head < minimum,
      failures.failed,
    );

    const reading = await answered(clock, read, failures.why).finally(() => {
      failures.stop();
      over.abort();
    });

    if (reading.tag === "other_fence" || reading.tag === "restored") {
      throw new Elsewhere(reading.tag);
    }

    if (reading.tag !== "entries") {
      throw new Broken(`the log of "${canvas}" is not complete: ${reading.tag}`);
    }

    minimum = reading.head;

    return { head: reading.head, entries: reading.entries.map(({ entry }) => entry) };
  };

  try {
    const { position: base, saved, ends, again, ...start } = await findStart(from, damaged);
    let { core } = start;
    const requests: Requests = new Map();
    const log = newLog(base, saved, from.keptLogBytes);
    const replay = { bytes: 0, more: false };
    let pending: Array<Uint8Array> = [];
    let newest: Uint8Array | undefined;

    for (let after = Math.max(0, base - 1); ;) {
      const { head, entries: page } = await readPage(after);
      const problem = explainFormat(page);

      if (problem !== null) {
        throw new Broken(problem);
      }

      if (after + page.length < base) {
        throw new Broken(`the log of "${canvas}" ends before its snapshot at ${base}`);
      }

      noteEnds(ends, requests, after, page);
      const entries = pending.concat(page.slice(Math.max(0, base - after)));
      replay.more = after + page.length < head;
      let loaded = entries.length;

      const full = core;

      const cause = trapIn(() => {
        loaded = feed(full, canvas, log.head(), entries, replay);
      });

      if (cause !== undefined) {
        const upToHere = async (): Promise<Core> => {
          const other = await again();

          for (let at = base; at < log.head();) {
            const old = await readPage(at);

            if (old.entries.length === 0) {
              throw new Broken(`the log of "${canvas}" ends after ${at}`);
            }

            feed(other, canvas, at, old.entries.slice(0, log.head() - at));
            at += old.entries.length;
            await clock.sleep(0, signal);
          }

          return other;
        };

        core = await upToHere();

        const bad = findTrap(core, canvas, log.head(), entries);

        if (bad !== undefined) {
          core = await upToHere();
          feed(core, canvas, log.head(), entries.slice(0, bad));
          log.push(entries.slice(0, bad));

          const unread = { head, entries: entries.slice(bad) };

          await readEnds(
            canvas,
            log.head(),
            unread,
            async (position) => {
              await clock.sleep(0, signal);

              return readPage(position);
            },
            ends,
            requests,
          );

          report(
            new Broken(
              `entry ${log.head() + 1} of "${canvas}" stops the core, so the canvas can only be read, up to entry ${log.head()} (R4). After the repair, open it again with reopen("${canvas}")`,
              { cause },
            ),
          );

          return { core, log, newest, damaged, unreadUpTo: head, ends, requests };
        }

        report(
          new Broken(`a core stopped while it loaded "${canvas}", and another one did not`, {
            cause,
          }),
        );
      }

      log.push(entries.slice(0, loaded));
      pending = entries.slice(loaded);
      newest = page.at(-1) ?? newest;
      after += page.length;

      if (after >= head) {
        return { core, log, newest, damaged, unreadUpTo: undefined, ends, requests };
      }

      await clock.sleep(0, signal);
    }
  } catch (error) {
    if (Error.isError(error) && error.name === "Elsewhere") {
      if (error.message === "restored") {
        from.restored();
      }

      return undefined;
    }

    throw error;
  }
}
