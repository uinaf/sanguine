import type {
  Ancestor,
  Author,
  Edit,
  Place,
  Point,
  Sender,
  StoredChange,
  Value,
} from "./messages.ts";
import { maxBytes, maxItems } from "./messages.ts";
import { plainValue, valueSize } from "./document.ts";
import { textSize } from "./values.ts";
import { plainAuthor, sameAuthor, Writers } from "./writers.ts";
import type { NamedObject } from "./writers.ts";

type RunState =
  | { readonly tag: "open" }
  | { readonly tag: "ended"; readonly position: number }
  | { readonly tag: "undone"; readonly position: number };

export type EarlierValue = { readonly value: Value; readonly writer: Author } | null;

export interface Home {
  readonly place: Place;
  readonly placeWriter: Author;
  readonly point: Point;
  readonly pointWriter: Author;
  readonly movedAt: number;
  readonly movedChange: number;
}

/** The run wrote it in a move that cannot go back any more. */
export const onlyWritten = "only written";

type Half<T> = (T & { readonly writer: Author }) | typeof onlyWritten | null;

export interface DeletedObject {
  readonly object: NamedObject;
  readonly ancestors: ReadonlyArray<Ancestor>;
  readonly at: number;
  readonly change: number;
}

/** What an undo has to know about one object that the run wrote to. Section 2 of SPEC.md. */
export interface Wrote {
  readonly made: boolean;
  readonly fields: ReadonlyMap<string, EarlierValue>;
  readonly home: Home | null;
  readonly order: Half<{ readonly order: Uint8Array }>;
  readonly point: Half<{ readonly point: Point }>;
  readonly deleted: DeletedObject | null;
}

export interface Run {
  readonly author: Author;
  readonly state: RunState;
  /** Null when the run has given them up. Empty for a run that is undone. */
  readonly wrote: ReadonlyMap<string, Wrote> | null;
}

export type Runs = ReadonlyMap<number, Run>;

export interface Records {
  readonly runs: Runs;
  /** The highest number of a run whose record is gone, or 0. */
  readonly forgottenRun: number;
}

export const noRecords: Records = { runs: new Map(), forgottenRun: 0 };

export const mostClosedRuns = 1000;

/** The author of an entry at this position. */
export const authorOf = (
  { id, agent }: Sender,
  { run, request }: Edit,
  position: number,
): Author => {
  const own = request?.kind.case === "startRun" ? position : run;

  return agent ? { id, agent: { run: own, personId: agent.personId } } : { id };
};

export const isOpen = (runs: Runs, run: number): boolean => runs.get(run)?.state.tag === "open";

/** Everybody may act by hand. An agent needs an open run of its own. */
export const mayAct = (runs: Runs, author: Author): boolean => {
  if (!author.agent) {
    return true;
  }

  const run = runs.get(author.agent.run);

  return run !== undefined && run.state.tag === "open" && sameAuthor(run.author, author);
};

export const startRun = (runs: Runs, position: number, author: Author): Runs =>
  new Map(runs).set(position, {
    author: plainAuthor(author),
    state: { tag: "open" },
    wrote: new Map(),
  });

const closedAt = ({ state }: Run): number => (state.tag === "open" ? 0 : state.position);

/**
 * Ends or undoes runs, all at one position. The records of the runs that closed longest ago can go. Of
 * those that closed together, the one that started first goes first.
 */
export const closeRuns = (
  { runs, forgottenRun }: Records,
  numbers: ReadonlyArray<number>,
  tag: "ended" | "undone",
  position: number,
): Records => {
  const next = new Map(runs);

  for (const number of numbers) {
    const run = runs.get(number);

    if (run) {
      const wrote = tag === "undone" ? new Map() : run.wrote;
      next.set(number, { ...run, state: { tag, position }, wrote });
    }
  }

  const closed = [...next].filter(([, { state }]) => state.tag !== "open");
  const tooMany = closed.length - mostClosedRuns;

  if (tooMany <= 0) {
    return { runs: next, forgottenRun };
  }

  const gone = closed
    .toSorted(([a, one], [b, other]) => closedAt(one) - closedAt(other) || a - b)
    .slice(0, tooMany)
    .map(([number]) => number);

  gone.forEach((number) => next.delete(number));

  return {
    runs: next,
    forgottenRun: gone.reduce((highest, number) => Math.max(highest, number), forgottenRun),
  };
};

export const closeRun = (
  records: Records,
  number: number,
  tag: "ended" | "undone",
  position: number,
): Records => closeRuns(records, [number], tag, position);

export const wroteNothing: Wrote = {
  made: false,
  fields: new Map(),
  home: null,
  order: null,
  point: null,
  deleted: null,
};

const valueOfHalf = <T>(half: Half<T>): (T & { readonly writer: Author }) | null =>
  half === onlyWritten ? null : half;

/** Notes what an edit of a run replaced, for its undo. The table in section 2 of SPEC.md. */
export const noteChanges = (
  runs: Runs,
  writers: ReadonlyArray<Author>,
  changes: ReadonlyArray<StoredChange>,
  position: number,
): Runs => {
  const [author] = writers;
  const number = author?.agent?.run ?? 0;
  const run = runs.get(number);

  if (!author || !run?.wrote) {
    return runs;
  }

  const wrote = new Map(run.wrote);
  const drafts = new Map<string, DraftOf>();

  const named = (writer: number): Author => {
    const found = writers[writer - 1];

    if (!found) {
      throw new Error(`an entry names writer ${writer}, and there is none`);
    }

    return plainAuthor(found);
  };

  for (const [index, { kind }] of changes.entries()) {
    if (kind.case === "unknown") {
      continue;
    }

    const id = kind.case === "deleted" ? kind.value.object.id : kind.value.objectId;
    const old = drafts.get(id) ?? copyOf(wrote.get(id) ?? wroteNothing);
    const next = noteChange(old, kind, named, { position, index });
    drafts.set(id, next);
    wrote.set(id, next);
  }

  return new Map(runs).set(number, { ...run, wrote });
};

const isOwn = (writer: number): boolean => writer === 1;

type DraftOf = Omit<Wrote, "fields"> & { readonly fields: Map<string, EarlierValue> };

const copyOf = (wrote: Wrote): DraftOf => ({ ...wrote, fields: new Map(wrote.fields) });

const noteChange = (
  old: DraftOf,
  kind: Exclude<StoredChange["kind"], { readonly case: "unknown" }>,
  named: (writer: number) => Author,
  { position, index }: { readonly position: number; readonly index: number },
): DraftOf => {
  switch (kind.case) {
    case "created":
      return { ...old, made: true };
    case "fieldSet": {
      const { field, replaced, replacedWriter } = kind.value;

      if (old.made && replacedWriter === 0) {
        return old;
      }

      if (isOwn(replacedWriter)) {
        if (!old.made && !old.fields.has(field.name)) {
          old.fields.set(field.name, null);
        }

        return old;
      }

      const earlier =
        replacedWriter === 0
          ? null
          : { value: plainValue(replaced), writer: named(replacedWriter) };

      old.fields.set(field.name, earlier);

      return old;
    }

    case "orderSet": {
      const { replaced, replacedWriter } = kind.value;

      if (isOwn(replacedWriter)) {
        return old;
      }

      const order = { order: replaced, writer: named(replacedWriter) };

      return { ...old, order, home: null, point: old.home ? onlyWritten : old.point };
    }

    case "pointSet": {
      const { replaced, replacedWriter } = kind.value;

      if (isOwn(replacedWriter)) {
        return old;
      }

      const point = { point: replaced, writer: named(replacedWriter) };

      return { ...old, point, home: null, order: old.home ? onlyWritten : old.order };
    }

    case "moved": {
      const { replacedPlace, replacedPlaceWriter, replacedPoint, replacedPointWriter } = kind.value;
      const isPlaceOwn = isOwn(replacedPlaceWriter);
      const isPointOwn = isOwn(replacedPointWriter);
      const moved = { movedAt: position, movedChange: index };

      if (old.home && isPlaceOwn && isPointOwn) {
        return { ...old, home: { ...old.home, ...moved } };
      }

      const order = isPlaceOwn ? valueOfHalf(old.order) : null;
      const point = isPointOwn ? valueOfHalf(old.point) : null;
      const isStillOwn = isPlaceOwn && isPointOwn && !order && !point;

      const home = {
        place: order ? { parentId: replacedPlace.parentId, order: order.order } : replacedPlace,
        placeWriter: order ? order.writer : named(replacedPlaceWriter),
        point: point ? point.point : replacedPoint,
        pointWriter: point ? point.writer : named(replacedPointWriter),
        ...moved,
      };

      return { ...old, order: null, point: null, home: isStillOwn ? null : home };
    }

    case "deleted": {
      const { object, ancestors } = kind.value;

      const deleted = {
        object: nameObject(object, named),
        ...{ ancestors, at: position, change: index },
      };

      return { ...old, deleted };
    }
  }
};

type Packed = Extract<StoredChange["kind"], { readonly case: "deleted" }>["value"]["object"];

export const nameObject = (
  { id, type, place, point, fields, placeWriter, pointWriter }: Packed,
  named: (writer: number) => Author,
): NamedObject => ({
  ...{ id, type, place, point },
  placeWriter: named(placeWriter),
  pointWriter: named(pointWriter),
  fields: fields.map(({ name, value, writer }) => ({ name, value, writer: named(writer) })),
});

export interface Size {
  readonly bytes: number;
  readonly items: number;
}

export const undoLimit: Size = { bytes: maxBytes.entry, items: maxItems.entry };

export const isAboveLimit = ({ bytes, items }: Size): boolean =>
  bytes > undoLimit.bytes || items > undoLimit.items;

/** The amounts of the table in section 6 of SPEC.md. */
export const amount = {
  undo: 1024,
  writer: 160,
  line: 64,
  field: 32,
  place: 48,
  half: 32,
  returned: 160,
} as const;

const sizes = new WeakMap<Run, Size>();

/** The most that the undo of this run can take. */
export const sizeOfRun = (run: Run): Size => {
  const known = sizes.get(run);

  if (known) {
    return known;
  }

  if (!run.wrote || run.state.tag === "undone") {
    return { bytes: 0, items: 0 };
  }

  const writers = new Writers();
  writers.numberOf(run.author);
  let bytes = amount.undo + amount.writer;
  let items = 1;

  for (const [id, wrote] of run.wrote) {
    const { deleted, home, order, point, fields } = wrote;
    const earlier = [...fields.values()];
    const halves = [valueOfHalf(order), valueOfHalf(point), ...earlier];
    halves.forEach((half) => half && writers.numberOf(half.writer));

    if (home) {
      writers.numberOf(home.placeWriter);
      writers.numberOf(home.pointWriter);
    }

    const size = deleted
      ? sizeOfDeleted(id, wrote, deleted, writers)
      : sizeOfLine(id, wrote, run.author);

    bytes += size.bytes;
    items += size.items;
  }

  const size = {
    bytes: bytes + amount.writer * writers.list.length,
    items: items + writers.list.length,
  };

  sizes.set(run, size);

  return size;
};

const earlierSize = (earlier: EarlierValue): number => (earlier ? valueSize(earlier.value) : 0);

const longestId = 64;

const sizeOfLine = (id: string, { fields, home, order, point }: Wrote, author: Author): Size => {
  let bytes = amount.line + textSize(id);

  for (const [name, earlier] of fields) {
    bytes += amount.field + textSize(name) + earlierSize(earlier);
  }

  if (home) {
    const { parentId, order: key } = home.place;
    const own = [home.placeWriter, home.pointWriter].filter((one) => sameAuthor(one, author));
    bytes += amount.place + textSize(parentId) + key.length + amount.half * (1 + own.length);
  }

  if (order) {
    bytes += amount.place + longestId + (valueOfHalf(order)?.order.length ?? 0);
  }

  return { bytes: bytes + (point ? amount.half : 0), items: 1 + fields.size };
};

const sizeOfDeleted = (
  id: string,
  { made, fields, home, order, point }: Wrote,
  { object, ancestors }: DeletedObject,
  writers: Writers,
): Size => {
  const { type, place } = object;
  const parents = [place.parentId, home?.place.parentId ?? "", ...ancestors.map((one) => one.id)];
  const keys = [place.order, home?.place.order, valueOfHalf(order)?.order];
  const longestParent = Math.max(...parents.map(textSize));
  const longestKey = Math.max(4, ...keys.map((key) => key?.length ?? 0));
  const present = new Map(object.fields.map(({ name, value }) => [name, valueSize(value)]));
  const names = new Set([...present.keys(), ...fields.keys()]);
  const isTouched = made || fields.size > 0 || home || order || point;

  writers.numberOf(object.placeWriter);
  writers.numberOf(object.pointWriter);
  object.fields.forEach(({ writer }) => writers.numberOf(writer));

  let bytes = amount.returned + textSize(id) + textSize(type) + longestParent + longestKey;
  let items = 1 + names.size;

  for (const name of names) {
    const value = Math.max(present.get(name) ?? 0, earlierSize(fields.get(name) ?? null));
    bytes += amount.field + textSize(name) + value;
  }

  if (isTouched) {
    bytes += amount.line + textSize(id) + 2 * amount.half;
    items += 1 + fields.size;

    for (const name of fields.keys()) {
      bytes += amount.field + textSize(name);
    }
  }

  return { bytes, items };
};
