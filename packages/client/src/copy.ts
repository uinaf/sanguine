import { ask, type Core, type WrittenObject } from "@sanguine.build/core";
import {
  decodeEntry,
  type Edit,
  type Entries,
  type Entry,
  type Sender,
} from "@sanguine.build/proto/v1";
import { patience } from "./budget.ts";
import { type Difference, newObjects } from "./objects.ts";
import { newRuns, type Runs } from "./runs.ts";
import type { Confirmed } from "./seen.ts";

type Filled = { core: Core; position: number; runs: Runs; historyId: string };

type Loading = Omit<Filled, "core"> & { core: Core | undefined; goal: number };

/** How far a core has read one history, and the runs in it. */
export type Place = Readonly<Omit<Filled, "core">>;

/** What a page can replay, including changes of rights and removals. */
export type KnownKind = Exclude<Entry["kind"], { case: "unknown" }>;

/**
 * What one core knows of a canvas. After a restore or a fault, a second core loads from the first
 * entry, and the old one stays on the screen until the new one is as far.
 */
export type Copy = {
  /** Live. It is always one whole answer of the core. */
  readonly objects: ReadonlyMap<string, WrittenObject>;
  readonly takeDifference: () => Difference;
  readonly confirmed: () => Confirmed;
  /** How often in a row no core opened. */
  readonly failures: () => number;
  readonly shown: () => Place;
  /** The one that takes the entries: the core that loads, or else the shown one. */
  readonly newest: () => Place;
  /** Both, the one that loads first. */
  readonly all: () => ReadonlyArray<Place>;
  readonly isLoading: () => boolean;
  readonly lacksCore: () => boolean;
  readonly openCore: () => Promise<void>;
  /** Begins at the first entry of another history. */
  readonly follow: (historyId: string, goal: number) => Promise<void>;
  /** Begins again at the first entry. It needs `openCore` before it takes any. */
  readonly restart: (historyId: string) => void;
  /** A copy that has to open a core for this history first gives a promise. */
  readonly name: (historyId: string) => Promise<void> | undefined;
  /** Hands over each entry before it reads the next one: the runs are then as that entry left them. */
  readonly load: (
    entries: Entries,
    each: (kind: KnownKind, position: number) => void,
    apply: Apply,
  ) => void;
  readonly preview: (by: Sender, edits: ReadonlyArray<Edit>) => void;
  /** Shows the core that loads, once it is as far as its goal. */
  readonly changeOver: () => void;
  /** Takes over what changed in the shown core. */
  readonly refresh: () => void;
  /** Afterwards a shared copy shows nothing any more. */
  readonly close: () => void;
};

export type CopyOptions = {
  readonly core: Core;
  readonly openCore: () => Promise<Core>;
  readonly historyId: string;
  readonly failed: () => void;
};

export class Broken extends Error {
  override readonly name = "Broken";
}

export type Apply = (core: Core, entries: Entries) => void;

function loadInto(core: Core, { after, entries }: Entries): void {
  const output = ask(core, { case: "load", value: { after, entries } });

  if (output.case !== "done") {
    throw new Broken(`the core does not take the entries after ${after}`);
  }
}

/** A trap in a batch tells us only which entries to try one at a time on the next pass. */
export function newReader() {
  let suspect: { first: number; last: number; stops: number } | undefined;

  function apply(core: Core, group: Entries): void {
    const first = group.after + 1;
    const last = group.after + group.entries.length;

    try {
      loadInto(core, group);
    } catch (error) {
      if (Error.isError(error) && error.name === "CoreTrapped") {
        const previous = suspect?.first === first ? suspect.stops : 0;

        suspect = { first, last, stops: first === last ? previous + 1 : 0 };
      }

      throw error;
    }
  }

  return {
    cannotLoad: () => (suspect?.stops ?? 0) >= 2,
    loaded(position: number) {
      if (suspect !== undefined && position >= suspect.last) {
        suspect = undefined;
      }
    },
    welcome(historyChanged: boolean, position: number) {
      if (historyChanged || (suspect !== undefined && position < suspect.first)) {
        suspect = undefined;
      }
    },
    pause(random: number) {
      const waits = patience.loadAgainMs;
      const index = Math.min((suspect?.stops ?? 0) - 1, waits.length - 1);
      const low = waits[index - 1] ?? 0;
      const high = waits[index] ?? patience.longestPauseMs;

      return low + random * (high - low);
    },
    load: (core: Core, group: Entries) => {
      const { after, entries } = group;

      if (
        suspect === undefined ||
        after >= suspect.last ||
        after + entries.length < suspect.first
      ) {
        apply(core, group);

        return;
      }

      for (const [index, entry] of entries.entries()) {
        apply(core, { after: after + index, entries: [entry] });
      }
    },
  };
}

export function readEntries(
  { after, entries }: Entries,
  runs: Runs,
  each: (kind: KnownKind, position: number) => void,
): void {
  for (const [index, bytes] of entries.entries()) {
    const entry = decodeEntry(bytes);
    const position = after + index + 1;

    if (!entry.ok || entry.value.kind.case === "unknown") {
      throw new Broken(`the core took entry ${position}, and this tab cannot read it`);
    }

    runs.read(entry.value, position);
    each(entry.value.kind, position);
  }
}

export function previewIn(core: Core, by: Sender, edits: ReadonlyArray<Edit>): void {
  const proposals = edits
    .toSorted((one, other) => one.number - other.number)
    .map((edit) => ({ sender: by, oldestOpenEdit: 1, edit }));

  const output = ask(core, { case: "preview", value: { proposals } });

  if (output.case !== "done" && output.case !== "known") {
    throw new Broken(`the core does not show the open edits: ${output.case}`);
  }
}

export type ShownReader = (
  core: Core,
  objects: ReadonlyMap<string, WrittenObject>,
  hasPreview: boolean,
  saved?: ReadonlyMap<string, WrittenObject>,
) => void;

export function newCopy(
  { core: first, openCore, historyId: its, failed }: CopyOptions,
  onShown?: ShownReader,
): Copy {
  const objects = newObjects();
  let confirmed: Confirmed = { historyId: "", position: 0 };
  let shown: Filled = { core: first, position: 0, runs: newRuns(), historyId: its };
  let next: Loading | undefined;
  let failures = 0;
  let hasPreview = false;
  let saved: ReadonlyMap<string, WrittenObject> | undefined;
  let loaded = false;
  onShown?.(first, objects.all, false);

  const newest = (): Filled | Loading => next ?? shown;

  async function openFor(empty: Omit<Loading, "core">): Promise<void> {
    try {
      const core = await openCore();

      failures = 0;
      next = { ...empty, core };
    } catch (error) {
      failures += 1;
      failed();
      throw error;
    }
  }

  return {
    objects: objects.all,
    takeDifference: objects.takeDifference,
    confirmed: () => confirmed,
    failures: () => failures,
    shown: () => shown,
    newest,
    all: () => (next === undefined ? [shown] : [next, shown]),
    isLoading: () => next !== undefined,
    lacksCore: () => next !== undefined && next.core === undefined,
    openCore: () => (next === undefined ? Promise.resolve() : openFor(next)),
    follow: (historyId, goal) => openFor({ position: 0, goal, runs: newRuns(), historyId }),
    restart(historyId) {
      next = {
        ...{ core: undefined, position: 0, goal: next?.goal ?? shown.position },
        ...{ runs: newRuns(), historyId },
      };
    },
    name(historyId) {
      newest().historyId = historyId;

      return undefined;
    },
    load({ after, entries }, each, apply) {
      const copy = newest();

      if (after !== copy.position) {
        throw new Broken(`the next entries follow ${after}, and this tab has ${copy.position}`);
      }

      if (copy.core === undefined) {
        throw new Broken("there is no core to take the entries");
      }

      apply(copy.core, { after, entries });
      readEntries({ after, entries }, copy.runs, each);
      copy.position += entries.length;

      if (copy === shown) {
        loaded = true;
        hasPreview = false;
        saved = undefined;
      }
    },
    preview(by, edits) {
      if (onShown && loaded && edits.length && !saved) {
        saved = objects.stage(shown.core);
      }

      previewIn(shown.core, by, edits);
      hasPreview = edits.length > 0;
    },
    changeOver() {
      if (next?.core !== undefined && next.position >= next.goal) {
        shown = { ...next, core: next.core };
        next = undefined;
        hasPreview = false;
        loaded = true;
        saved = undefined;
      }
    },
    refresh() {
      objects.follow(shown.core);
      loaded = false;
      confirmed = { historyId: shown.historyId, position: shown.position };
      onShown?.(shown.core, objects.all, hasPreview, saved);
    },
    close: () => {},
  };
}
