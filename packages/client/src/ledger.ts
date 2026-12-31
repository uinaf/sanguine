import { withWriters, type WrittenObject } from "@sanguine.build/core";
import {
  type Author,
  type Entry,
  KeptReason,
  type Returned,
  type StoredChange,
  type Undo,
  type Value,
} from "@sanguine.build/proto/v1";

/** `gone` is the object as it was when somebody deleted it. It is there also when that was later. */
export type KeptPart = { readonly object: string; readonly gone: WrittenObject | undefined } & (
  | { readonly what: "object"; readonly why: "deleted" }
  | {
      readonly what: "object";
      readonly why: "held" | "inUse";
      /** Missing when the undo had no room for another name. */
      readonly writer: Author | undefined;
    }
  | {
      readonly what: "field";
      readonly why: "changed" | "held" | "objectFull";
      readonly field: string;
      /** What the undo kept. The field can have another value by now. */
      readonly value: Value;
      readonly writer: Author;
    }
  | {
      readonly what: "place" | "point";
      readonly why: "changed" | "held" | "blocked";
      /** Missing when the undo had no room for another name. */
      readonly writer: Author | undefined;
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
  /** The person's Stop or undo of an open run (S13). A later undo keeps the original Stop. */
  readonly stoppedAt?: { readonly position: number; readonly at: number };
  /** 0 when the agent did not know it. */
  readonly plannedObjects: number;
  readonly changedObjects: number;
  readonly state:
    | { readonly case: "open" }
    | (Closing & { readonly case: "ended"; readonly reason: "finished" | "stopped" | "failed" })
    | (Closing & {
        readonly case: "undone";
        /** How many fields, places and points went back, and objects that came back or went away. */
        readonly back: number;
        /** The objects that came back in another parent, because their own is gone, held or full. */
        readonly elsewhere: ReadonlyArray<string>;
        readonly kept: ReadonlyArray<KeptPart>;
      });
};

/** The objects that a run changed, each with the position of its first change. */
export type Touched = Map<string, number>;

/**
 * What the runs of a canvas need of its log and what grows with it. All readers of one copy share it, so
 * it is there once. A reader can be behind another one. So it answers for a position, and never says what
 * is true now.
 */
export type Ledger = {
  /** Takes each entry once, in the order of the log. Each reader brings every entry. */
  readonly read: (entry: Entry, position: number) => void;
  /** Undefined when some reader has already seen the end of the run. */
  readonly touchedBy: (run: number) => Touched | undefined;
  /** What the undo at this position left alone. */
  readonly keptAt: (position: number) => ReadonlyArray<KeptPart>;
  /** The deleted objects of this position in which an agent had written. */
  readonly goneAt: (position: number) => ReadonlyArray<WrittenObject>;
  /**
   * Gives the run as another reader made it at this position. The entries before it decide the run, so
   * both are equal, and all readers can keep the same value.
   */
  readonly share: (run: Run, position: number) => Run;
};

type Written = { readonly value: Value; readonly writer: Author };

const none: ReadonlyArray<never> = Object.freeze([]);

export function objectIn({ kind }: StoredChange): string {
  switch (kind.case) {
    case "created":
    case "moved":
    case "pointSet":
    case "orderSet":
    case "fieldSet":
      return kind.value.objectId;
    case "deleted":
      return kind.value.object.id;
    case "unknown":
      throw new RangeError("the log has a change that nobody knows");
  }
}

function whyPlaced(reason: KeptReason): "changed" | "held" | "blocked" | undefined {
  switch (reason) {
    case KeptReason.unspecified:
      return undefined;
    case KeptReason.changed:
      return "changed";
    case KeptReason.held:
      return "held";
    default:
      return "blocked";
  }
}

function whyField(reason: KeptReason): "changed" | "held" | "objectFull" {
  if (reason === KeptReason.changed) {
    return "changed";
  }

  return reason === KeptReason.held ? "held" : "objectFull";
}

export function touch(
  touched: Touched,
  changes: ReadonlyArray<StoredChange>,
  position: number,
): void {
  for (const change of changes) {
    const id = objectIn(change);

    if (!touched.has(id)) {
      touched.set(id, position);
    }
  }
}

function freeze(run: Run): Run {
  if (run.state.case === "undone") {
    Object.freeze(run.state.kept).forEach((part) => Object.freeze(part));
    Object.freeze(run.state.elsewhere);
  }

  Object.freeze(run.state);

  return Object.freeze(run);
}

export function newLedger(revisions?: Map<string, number>): Ledger {
  const written = new Map<string, Map<string, Written> | undefined>();
  const gone = new Map<string, WrittenObject>();
  const touched = new Map<number, Touched>();
  const owners = new Map<number, string>();
  const keptAt = new Map<number, ReadonlyArray<KeptPart>>();
  const goneAt = new Map<number, ReadonlyArray<WrittenObject>>();
  const newest = new Map<number, { readonly run: Run; readonly position: number }>();
  let last = 0;
  let fault: { readonly position: number; readonly error: unknown } | undefined;

  function readChange(
    { kind }: StoredChange,
    { writers }: Entry,
    writer: Author,
  ): ReadonlyArray<WrittenObject> {
    if (kind.case === "unknown") {
      throw new RangeError("the log has a change that nobody knows");
    }

    if (kind.case === "deleted") {
      return written.delete(kind.value.object.id)
        ? withWriters({ objects: [kind.value.object], writers })
        : none;
    }

    if (kind.case === "fieldSet") {
      const { objectId, field } = kind.value;
      const fields = written.get(objectId) ?? new Map<string, Written>();

      if (writer.agent !== undefined || fields.has(field.name)) {
        fields.set(field.name, { value: field.value, writer });
        written.set(objectId, fields);
      }
    } else if (writer.agent !== undefined && !written.has(kind.value.objectId)) {
      written.set(kind.value.objectId, undefined);
    }

    return none;
  }

  function comeBack({ object }: Returned, writers: ReadonlyArray<Author>): void {
    if (object === undefined || !gone.delete(object.id)) {
      return;
    }

    const fields = object.fields.flatMap(({ name, value, writer: place }) => {
      const writer = writers[place - 1];

      return value === undefined || writer === undefined
        ? []
        : [[name, { value, writer }] as const];
    });

    written.set(object.id, new Map(fields));
  }

  function readUndo(
    { objects, returned }: Undo,
    writers: ReadonlyArray<Author>,
  ): ReadonlyArray<KeptPart> {
    const kept: Array<KeptPart> = [];

    returned.forEach((each) => comeBack(each, writers));

    for (const line of objects) {
      const { objectId, back, keptFields, removed } = line;
      const fields = written.get(objectId);
      const part = { object: objectId, gone: gone.get(objectId) };

      if (removed) {
        written.delete(objectId);
      }

      const place = whyPlaced(line.placeStays);
      const point = whyPlaced(line.pointStays);

      if (place !== undefined) {
        kept.push({ ...part, what: "place", why: place, writer: writers[line.placeWriter - 1] });
      }

      if (point !== undefined) {
        kept.push({ ...part, what: "point", why: point, writer: writers[line.pointWriter - 1] });
      }

      for (const { name, value, writer: place } of back) {
        const writer = writers[place - 1];

        if (value === undefined || writer === undefined) {
          fields?.delete(name);
        } else {
          fields?.set(name, { value, writer });
        }
      }

      for (const { field, reason } of keptFields) {
        const now = fields?.get(field);

        if (now === undefined) {
          throw new RangeError(`an undo kept ${field} of ${objectId}, and no run wrote it`);
        }

        kept.push({ ...part, what: "field", why: whyField(reason), field, ...now });
      }

      if (line.objectStays === KeptReason.deleted) {
        kept.push({ ...part, what: "object", why: "deleted" });
      } else if (line.objectStays !== KeptReason.unspecified) {
        const why = line.objectStays === KeptReason.held ? "held" : "inUse";

        kept.push({ ...part, what: "object", why, writer: writers[line.objectWriter - 1] });
      }
    }

    return kept;
  }

  function take(entry: Entry, position: number): void {
    const { kind, writers } = entry;
    const [by] = writers;

    if (kind.case === "accessEnded") {
      if (kind.value.endsRuns) {
        for (const [run, person] of owners) {
          if (person === kind.value.personId) {
            touched.delete(run);
            owners.delete(run);
          }
        }
      }

      return;
    }

    if (by === undefined) {
      throw new RangeError(`nobody made the entry at ${position}`);
    }

    switch (kind.case) {
      case "edit": {
        const { changes } = kind.value;
        const removed = changes.flatMap((each) => readChange(each, entry, by));

        if (revisions) {
          for (const change of changes) {
            if (change.kind.case === "deleted") {
              revisions.delete(change.kind.value.object.id);
            } else {
              revisions.set(objectIn(change), position);
            }
          }
        }

        const objects = by.agent && touched.get(by.agent.run);

        removed.forEach((object) => gone.set(object.id, object));

        if (removed.length > 0) {
          goneAt.set(position, removed);
        }

        if (objects !== undefined) {
          touch(objects, changes, position);
        }

        break;
      }

      case "runStarted":
        touched.set(position, new Map());

        if (by.agent) {
          owners.set(position, by.agent.personId);
        }

        break;
      case "runEnded":
        owners.delete(kind.value.run);
        touched.delete(kind.value.run);
        break;
      case "undo":
        if (revisions) {
          for (const { object } of kind.value.returned) {
            if (object) {
              revisions.set(object.id, position);
            }
          }

          for (const { objectId, back, place, point, removed } of kind.value.objects) {
            if (removed) {
              revisions.delete(objectId);
            } else if (back.length > 0 || place !== undefined || point !== undefined) {
              revisions.set(objectId, position);
            }
          }
        }

        owners.delete(kind.value.run);
        touched.delete(kind.value.run);
        keptAt.set(position, readUndo(kind.value, writers));
        break;
      case "unknown":
        break;
    }
  }

  return {
    read: (entry, position) => {
      if (fault !== undefined && position >= fault.position) {
        throw fault.error;
      }

      if (position <= last) {
        return;
      }

      try {
        take(entry, position);
        last = position;
      } catch (error) {
        fault = { position, error };
        throw error;
      }
    },
    touchedBy: (run) => touched.get(run),
    share: (run, position) => {
      const known = newest.get(run.number);

      if (known !== undefined && known.position >= position) {
        return known.position === position ? known.run : run;
      }

      newest.set(run.number, { run: freeze(run), position });

      return run;
    },
    keptAt: (position) => keptAt.get(position) ?? none,
    goneAt: (position) => goneAt.get(position) ?? none,
  };
}
