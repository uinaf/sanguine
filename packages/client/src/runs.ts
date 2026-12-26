import { withWriters, type WrittenObject } from "@sanguine.build/core";
import {
  type Author,
  type Entry,
  KeptReason,
  isKnownRunEnd,
  RunEnd,
  type StoredChange,
  type Undo,
  type Value,
} from "@sanguine.build/proto/v1";

/** `gone` is the object as it was when somebody deleted it. It is there also when that was later. */
export type KeptPart = { readonly object: string; readonly gone: WrittenObject | undefined } & (
  | { readonly why: "deleted" }
  | {
      readonly why: "changed";
      readonly field: string;
      /** What the undo kept. The field can have another value by now. */
      readonly value: Value;
      readonly writer: Author;
    }
);

type Closing = { readonly position: number; readonly by: Author; readonly at: number };

/** One piece of work of an agent. An open one can still go on, or its agent is gone: nobody knows. */
export type Run = {
  readonly number: number;
  readonly name: string;
  readonly agent: string;
  /** Who is responsible for the agent. */
  readonly person: string;
  readonly startedAt: number;
  /** 0 when the agent did not know it. */
  readonly plannedObjects: number;
  readonly changedObjects: number;
  readonly state:
    | { readonly case: "open" }
    | (Closing & { readonly case: "ended"; readonly reason: "finished" | "stopped" | "failed" })
    | (Closing & {
        readonly case: "undone";
        /** How many fields got their earlier value. */
        readonly back: number;
        readonly kept: ReadonlyArray<KeptPart>;
      });
};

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

type Written = { readonly value: Value; readonly writer: Author };

export function newRuns(): Runs {
  const runs = new Map<number, Run>();
  const touched = new Map<number, Set<string>>();
  const written = new Map<string, Map<string, Written>>();
  const gone = new Map<string, WrittenObject>();
  let list: ReadonlyArray<Run> | undefined;

  function change(number: number, news: Partial<Run>): void {
    const run = runs.get(number);

    if (run === undefined) {
      throw new RangeError(`the log has no start of run ${number}`);
    }

    runs.set(number, { ...run, ...news });
    list = undefined;
  }

  function remove(object: WrittenObject): void {
    if (!written.delete(object.id)) {
      return;
    }

    gone.set(object.id, object);

    for (const { number, state } of runs.values()) {
      if (state.case === "undone" && state.kept.some((part) => part.object === object.id)) {
        const kept = state.kept.map((part) =>
          part.object === object.id ? { ...part, gone: object } : part,
        );

        change(number, { state: { ...state, kept } });
      }
    }
  }

  function readChange({ kind }: StoredChange, { writers }: Entry, writer: Author): string {
    switch (kind.case) {
      case "created":
      case "moved":
      case "pointSet":
      case "orderSet":
        return kind.value.objectId;
      case "fieldSet": {
        const { objectId, field } = kind.value;
        const fields = written.get(objectId) ?? new Map<string, Written>();

        if (writer.agent !== undefined || fields.has(field.name)) {
          fields.set(field.name, { value: field.value, writer });
          written.set(objectId, fields);
        }

        return objectId;
      }

      case "deleted": {
        const { object } = kind.value;

        withWriters({ objects: [object], writers }).forEach(remove);

        return object.id;
      }

      case "unknown":
        throw new RangeError("the log has a change that nobody knows");
    }
  }

  function readUndo({ objects }: Undo, writers: ReadonlyArray<Author>): Array<KeptPart> {
    const kept: Array<KeptPart> = [];

    for (const { objectId, back, keptParts } of objects) {
      const fields = written.get(objectId);

      for (const { name, value, writer: place } of back) {
        const writer = writers[place - 1];

        if (value === undefined || writer === undefined) {
          fields?.delete(name);
        } else {
          fields?.set(name, { value, writer });
        }
      }

      for (const { field, reason } of keptParts) {
        const part = { object: objectId, gone: gone.get(objectId) };
        const now = fields?.get(field);

        if (reason === KeptReason.deleted) {
          kept.push({ ...part, why: "deleted" });
        } else if (now === undefined) {
          throw new RangeError(`an undo kept ${field} of ${objectId}, and no run wrote it`);
        } else {
          kept.push({ ...part, why: "changed", field, ...now });
        }
      }
    }

    return kept;
  }

  return {
    read: (entry, position) => {
      const { kind, writers, savedAt: at } = entry;
      const [by] = writers;

      if (by === undefined) {
        throw new RangeError(`nobody made the entry at ${position}`);
      }

      switch (kind.case) {
        case "edit": {
          const ids = kind.value.changes.map((each) => readChange(each, entry, by));
          const objects = by.agent && touched.get(by.agent.run);

          if (by.agent !== undefined && objects !== undefined) {
            const before = objects.size;

            ids.forEach((id) => objects.add(id));

            if (objects.size > before) {
              change(by.agent.run, { changedObjects: objects.size });
            }
          }

          break;
        }

        case "runStarted": {
          const { name, plannedObjects } = kind.value;

          touched.set(position, new Set());
          runs.set(position, {
            ...{ number: position, name, agent: by.id, person: by.agent?.personId ?? "" },
            ...{ startedAt: at, plannedObjects, changedObjects: 0, state: { case: "open" } },
          });
          list = undefined;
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
          const { run, objects } = kind.value;
          const back = objects.reduce((sum, each) => sum + each.back.length, 0);
          const kept = readUndo(kind.value, writers);

          touched.delete(run);
          change(run, { state: { case: "undone", position, by, at, back, kept } });
          break;
        }

        case "accessEnded":
        case "unknown":
          break;
      }
    },
    get: (number) => runs.get(number),
    list: () => (list ??= [...runs.values()].toReversed()),
  };
}
