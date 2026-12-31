import type { WrittenObject } from "@sanguine.build/core";
import { type Author, type Entry, isKnownRunEnd, RunEnd } from "@sanguine.build/proto/v1";

import { type Ledger, newLedger, objectIn, type Run, type Touched, touch } from "./ledger.ts";

export type { KeptPart, Run } from "./ledger.ts";

export type Runs = {
  /** Takes the entries of the log in their order. */
  readonly read: (entry: Entry, position: number) => void;
  readonly get: (number: number) => Run | undefined;
  /** Newest first. It stays the same value until a run changes, and so does each run in it. */
  readonly list: () => ReadonlyArray<Run>;
};

type KnownEnd = Exclude<(typeof RunEnd)[keyof typeof RunEnd], typeof RunEnd.unspecified>;

const ends = {
  [RunEnd.finished]: "finished",
  [RunEnd.stopped]: "stopped",
  [RunEnd.failed]: "failed",
} as const satisfies Record<KnownEnd, string>;

function endOf(reason: RunEnd): (typeof ends)[KnownEnd] {
  if (!isKnownRunEnd(reason) || reason === RunEnd.unspecified) {
    throw new RangeError(`the log has an end of a run that nobody knows: ${reason}`);
  }

  return ends[reason];
}

/** The runs as one reader has seen them. What is large or grows with the log is in the ledger. */
export function newRuns(ledger: Ledger = newLedger()): Runs {
  const runs = new Map<number, Run>();
  const touched = new Map<number, Touched>();
  const news = new Set<number>();
  let list: ReadonlyArray<Run> | undefined;

  function put(run: Run): void {
    runs.set(run.number, run);
    news.add(run.number);
    list = undefined;
  }

  function change(number: number, what: Partial<Run>): void {
    const run = runs.get(number);

    if (run === undefined) {
      throw new RangeError(`the log has no start of run ${number}`);
    }

    const { state } = what;

    const stopped =
      state?.case === "ended" && state.reason === "stopped" && state.by.agent === undefined;

    if (run.state.case === "open" && (stopped || state?.case === "undone")) {
      const stoppedAt = Object.freeze({ position: state.position, at: state.at });

      put({ ...run, ...what, stoppedAt });
    } else {
      put({ ...run, ...what });
    }
  }

  function setGone(id: string, gone: WrittenObject | undefined): void {
    for (const { number, state } of runs.values()) {
      if (state.case === "undone" && state.kept.some((part) => part.object === id)) {
        const kept = state.kept.map((part) => (part.object === id ? { ...part, gone } : part));

        change(number, { state: { ...state, kept } });
      }
    }
  }

  return {
    read: (entry, position) => {
      const { kind, writers, savedAt: at } = entry;

      const by: Author | undefined =
        kind.case === "accessEnded" ? { id: kind.value.by } : writers[0];

      ledger.read(entry, position);

      if (by === undefined) {
        throw new RangeError(`nobody made the entry at ${position}`);
      }

      switch (kind.case) {
        case "edit": {
          const { changes } = kind.value;
          const objects = by.agent && touched.get(by.agent.run);

          ledger.goneAt(position).forEach((object) => setGone(object.id, object));

          if (by.agent !== undefined && objects !== undefined) {
            touch(objects, changes, position);

            const ids = new Set(changes.map(objectIn));
            const more = [...ids].filter((id) => objects.get(id) === position).length;

            if (more > 0) {
              const before = runs.get(by.agent.run)?.changedObjects ?? 0;

              change(by.agent.run, { changedObjects: before + more });
            }
          }

          break;
        }

        case "runStarted": {
          const { name, plannedObjects } = kind.value;

          touched.set(position, ledger.touchedBy(position) ?? new Map());
          put({
            ...{ number: position, name, agent: by.id, person: by.agent?.personId ?? "" },
            ...{ startedAt: at, plannedObjects, changedObjects: 0, state: { case: "open" } },
          });
          break;
        }

        case "runEnded": {
          const { run, reason } = kind.value;

          touched.delete(run);
          change(run, {
            state: {
              ...{ case: "ended", position, by, at },
              reason: endOf(reason),
            },
          });
          break;
        }

        case "undo": {
          const { run, objects, returned } = kind.value;
          const kept = ledger.keptAt(position);

          const back = objects.reduce(
            (sum, each) =>
              sum +
              each.back.length +
              Number(each.place !== undefined) +
              Number(each.point !== undefined) +
              Number(each.removed),
            returned.length,
          );

          const elsewhere = returned.flatMap(({ object, elsewhere: isElsewhere }) =>
            object !== undefined && isElsewhere ? [object.id] : [],
          );

          touched.delete(run);
          returned.forEach(({ object }) => object && setGone(object.id, undefined));
          change(run, { state: { case: "undone", position, by, at, back, elsewhere, kept } });
          break;
        }

        case "accessEnded": {
          if (kind.value.endsRuns) {
            for (const run of runs.values()) {
              if (run.state.case === "open" && run.person === kind.value.personId) {
                touched.delete(run.number);
                put({ ...run, state: { case: "ended", reason: "stopped", position, by, at } });
              }
            }
          }

          break;
        }

        case "unknown":
          break;
      }

      for (const number of news) {
        const run = runs.get(number);

        if (run !== undefined) {
          runs.set(number, ledger.share(run, position));
        }
      }

      news.clear();
    },
    get: (number) => runs.get(number),
    list: () => (list ??= [...runs.values()].toReversed()),
  };
}
