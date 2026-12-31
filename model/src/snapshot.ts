import { isTooLarge, isTree } from "./document.ts";
import type { Held, HeldObject } from "./document.ts";
import { decodeSnapshotPart, encodeSnapshotPart, maxBytes, RunStage } from "./messages.ts";
import type { Ancestor, Author, Place, Point, SnapshotPart, Value } from "./messages.ts";
import type { Client, Copy } from "./model.ts";
import { isAboveLimit, mostClosedRuns, nameObject, onlyWritten, sizeOfRun } from "./runs.ts";
import type { EarlierValue, Home, Run, Size, Wrote } from "./runs.ts";
import { hasUnknownPart } from "./unknown.ts";
import { byBytes, same } from "./values.ts";
import { packObject, plainAuthor, sameAuthor, Writers } from "./writers.ts";
import type { NamedObject } from "./writers.ts";

type Settled = NonNullable<ReturnType<Client["settled"]["get"]>>;

interface Placed {
  readonly name: string;
  readonly value: Value;
  readonly writer: Author;
  readonly position: number;
}

/** What a snapshot holds, one after the other, in the order of section 8a of SPEC.md. */
export type Item =
  | { readonly tag: "end"; readonly personId: string; readonly position: number }
  | {
      readonly tag: "object";
      readonly id: string;
      readonly type: string;
      readonly gonePosition: number;
      readonly place: Place;
      readonly placeWriter: Author;
      readonly placePosition: number;
      readonly point: Point;
      readonly pointWriter: Author;
      readonly pointPosition: number;
      readonly fields: ReadonlyArray<Placed>;
    }
  | { readonly tag: "deleted"; readonly id: string }
  | { readonly tag: "client"; readonly clientId: string; readonly floor: number }
  | {
      readonly tag: "saved";
      readonly clientId: string;
      readonly number: number;
      readonly digest: Uint8Array;
      readonly position: number;
    }
  | {
      readonly tag: "run";
      readonly author: Author;
      readonly stage: SnapshotPart["runs"][number]["stage"];
      readonly closedAt: number;
      readonly tooOld: boolean;
      readonly undoSize: number;
      readonly undoItems: number;
    }
  | {
      readonly tag: "earlier";
      readonly run: number;
      readonly objectId: string;
      readonly what: Known;
    };

type Of<T extends Item["tag"]> = Extract<Item, { readonly tag: T }>;

type Known =
  | { readonly case: "made" }
  | { readonly case: "object"; readonly object: NamedObject }
  | {
      readonly case: "ancestors";
      readonly ancestors: ReadonlyArray<Ancestor>;
      readonly at: number;
      readonly change: number;
    }
  | ({ readonly case: "move" } & Home)
  | { readonly case: "order"; readonly order: Uint8Array; readonly writer: Author | null }
  | { readonly case: "point"; readonly point: Point | null; readonly writer: Author | null }
  | { readonly case: "field"; readonly name: string; readonly before: EarlierValue };

const kinds = ["made", "object", "ancestors", "move", "order", "point", "field"] as const;

const formatOfParts = 2;

const runOf = (author: Author): number => author.agent?.run ?? 0;

const inOrder = <T>(map: ReadonlyMap<string, T>): ReadonlyArray<readonly [string, T]> =>
  [...map].toSorted(([a], [b]) => byBytes(a, b));

const knownOf = ({ made, deleted, home, order, point, fields }: Wrote): ReadonlyArray<Known> => [
  ...(made ? [{ case: "made" } as const] : []),
  ...(deleted
    ? ([
        { case: "object", object: deleted.object },
        {
          case: "ancestors",
          ancestors: deleted.ancestors,
          at: deleted.at,
          change: deleted.change,
        },
      ] as const)
    : []),
  ...(home ? [{ case: "move", ...home } as const] : []),
  ...(order
    ? [
        order === onlyWritten
          ? ({ case: "order", order: new Uint8Array(), writer: null } as const)
          : ({ case: "order", ...order } as const),
      ]
    : []),
  ...(point
    ? [
        point === onlyWritten
          ? ({ case: "point", point: null, writer: null } as const)
          : ({ case: "point", ...point } as const),
      ]
    : []),
  ...inOrder(fields).map(([name, before]) => ({ case: "field", name, before }) as const),
];

const itemsOfRun = (run: Run): ReadonlyArray<Item> => {
  const { author, state, wrote } = run;
  const { bytes: undoSize, items: undoItems } = sizeOfRun(run);

  const head: Item = {
    tag: "run",
    author,
    stage: RunStage[state.tag],
    closedAt: state.tag === "open" ? 0 : state.position,
    tooOld: wrote === null,
    undoSize,
    undoItems,
  };

  const earlier = inOrder(wrote ?? new Map<string, Wrote>()).flatMap(([objectId, one]) =>
    knownOf(one).map((what): Item => ({ tag: "earlier", run: runOf(author), objectId, what })),
  );

  return [head, ...earlier];
};

/** A refusal and the answer `undone` are not in it, because no entry has them. */
export const itemsIn = ({ document, clients, ends, runs }: Copy): ReadonlyArray<Item> => [
  ...inOrder(document.objects).map(
    ([id, { type, goneAt, fields, placeAt, pointAt, ...tree }]): Item => ({
      tag: "object",
      id,
      type,
      gonePosition: goneAt,
      ...tree,
      placePosition: placeAt,
      pointPosition: pointAt,
      fields: inOrder(fields).map(([name, { value, writer, at }]) => ({
        name,
        value,
        writer,
        position: at,
      })),
    }),
  ),
  ...[...document.deleted].toSorted(byBytes).map((id): Item => ({ tag: "deleted", id })),
  ...inOrder(clients).flatMap(([clientId, { floor, settled }]): ReadonlyArray<Item> => {
    const saved = [...settled]
      .toSorted(([a], [b]) => a - b)
      .flatMap(([number, { digest, outcome }]): ReadonlyArray<Item> =>
        outcome.case === "saved"
          ? [{ tag: "saved", clientId, number, digest, position: outcome.value.position }]
          : [],
      );

    return saved.length === 0 ? [] : [{ tag: "client", clientId, floor }, ...saved];
  }),
  ...inOrder(ends).map(([personId, position]): Item => ({ tag: "end", personId, position })),
  ...[...runs].toSorted(([a], [b]) => a - b).flatMap(([, run]) => itemsOfRun(run)),
];

type Head = Of<"client" | "run">;

type Inner = Of<"saved" | "earlier">;

const isInner = (item: Item | undefined): item is Inner =>
  item?.tag === "saved" || item?.tag === "earlier";

const isHead = (item: Item): item is Head => item.tag === "client" || item.tag === "run";

const sizeOf = (item: Item): number => {
  if (item.tag === "object") {
    return JSON.stringify(item).length;
  }

  const value = item.tag === "earlier" ? JSON.stringify(item.what).length : 0;

  return 64 + value;
};

const wantedSize = 4096;

const cutItems = (items: ReadonlyArray<Item>): ReadonlyArray<ReadonlyArray<Item>> => {
  const parts: Array<Array<Item>> = [[]];
  let size = 0;
  let head: Head | null = null;

  for (const [at, item] of items.entries()) {
    const part = parts.at(-1);
    const isFull = size > 0 && size + sizeOf(item) > wantedSize;
    const isFirstSaved = item.tag === "saved" && items[at - 1]?.tag === "client";
    head = isHead(item) ? item : head;

    if (part && (!isFull || isFirstSaved)) {
      part.push(item);
    } else {
      parts.push(isInner(item) && head ? [head, item] : [item]);
      size = 0;
    }

    size += sizeOf(item);
  }

  return parts;
};

const packPart = (
  items: ReadonlyArray<Item>,
  about: Pick<SnapshotPart, "position" | "number" | "more" | "forgottenRun">,
): SnapshotPart => {
  const writers = new Writers();
  const objects: Array<SnapshotPart["objects"][number]> = [];
  const deletedIds: Array<string> = [];
  const clients: Array<SnapshotPart["clients"][number]> = [];
  const ends: Array<SnapshotPart["ends"][number]> = [];
  const runs: Array<SnapshotPart["runs"][number]> = [];
  let saved: Array<SnapshotPart["clients"][number]["saved"][number]> = [];
  let earlier: Array<SnapshotPart["runs"][number]["earlier"][number]> = [];

  for (const item of items) {
    switch (item.tag) {
      case "object": {
        const { id, type, gonePosition, fields, place, placePosition, point, pointPosition } = item;

        const packed = fields.map(({ writer, ...field }) => ({
          ...field,
          writer: writers.numberOf(writer),
        }));

        objects.push({
          ...{ id, type, gonePosition, place, placePosition, point, pointPosition },
          fields: packed,
          placeWriter: writers.numberOf(item.placeWriter),
          pointWriter: writers.numberOf(item.pointWriter),
        });
        break;
      }

      case "deleted":
        deletedIds.push(item.id);
        break;
      case "client":
        saved = [];
        clients.push({ clientId: item.clientId, floor: item.floor, saved });
        break;
      case "saved": {
        const { number, digest, position } = item;
        saved.push({ number, digest, position });
        break;
      }

      case "end":
        ends.push({ personId: item.personId, position: item.position });
        break;
      case "run": {
        const { author, stage, closedAt, tooOld, undoSize, undoItems } = item;
        earlier = [];
        const head = { stage, closedAt, tooOld, undoSize, undoItems };
        runs.push({ author: writers.numberOf(author), ...head, earlier });
        break;
      }

      case "earlier":
        earlier.push({ objectId: item.objectId, kind: packKnown(item.what, writers) });
    }
  }

  return {
    format: formatOfParts,
    ...about,
    writers: writers.list,
    objects,
    deletedIds,
    clients,
    ends,
    runs,
  };
};

const packKnown = (
  what: Known,
  writers: Writers,
): SnapshotPart["runs"][number]["earlier"][number]["kind"] => {
  const numberOf = (writer: Author | null): number => (writer ? writers.numberOf(writer) : 0);

  switch (what.case) {
    case "made":
      return { case: "made", value: {} };
    case "object":
      return { case: "object", value: packObject(what.object, writers) };
    case "ancestors":
      return {
        case: "ancestors",
        value: { ancestors: what.ancestors, deletedAt: what.at, deletedChange: what.change },
      };
    case "move": {
      const { place, point, movedAt, movedChange } = what;
      const placeWriter = numberOf(what.placeWriter);
      const pointWriter = numberOf(what.pointWriter);
      const value = { place, placeWriter, point, pointWriter, movedAt, movedChange };

      return { case: "move", value };
    }

    case "order":
      return { case: "order", value: { order: what.order, writer: numberOf(what.writer) } };
    case "point":
      return {
        case: "point",
        value: { ...(what.point && { point: what.point }), writer: numberOf(what.writer) },
      };
    case "field": {
      const { name, before } = what;
      const value = before ? { value: before.value } : {};

      return { case: "field", value: { name, ...value, writer: numberOf(before?.writer ?? null) } };
    }
  }
};

const readKnown = (
  { kind }: SnapshotPart["runs"][number]["earlier"][number],
  writers: ReadonlyArray<Author>,
): Known | null => {
  const nameOf = (number: number): Author | null => {
    const writer = writers[number - 1];

    return writer ? plainAuthor(writer) : null;
  };

  switch (kind.case) {
    case "made":
      return { case: "made" };
    case "object": {
      const { fields, placeWriter, pointWriter } = kind.value;
      const all = [...fields.map(({ writer }) => writer), placeWriter, pointWriter];

      return all.every((number) => nameOf(number))
        ? { case: "object", object: nameObject(kind.value, (number) => nameOf(number) ?? nobody) }
        : null;
    }

    case "ancestors": {
      const { ancestors, deletedAt: at, deletedChange: change } = kind.value;

      return { case: "ancestors", ancestors, at, change };
    }

    case "move": {
      const { place, point, movedAt, movedChange } = kind.value;
      const placeWriter = nameOf(kind.value.placeWriter);
      const pointWriter = nameOf(kind.value.pointWriter);

      return placeWriter && pointWriter
        ? { case: "move", place, placeWriter, point, pointWriter, movedAt, movedChange }
        : null;
    }

    case "order": {
      const { order, writer: number } = kind.value;
      const writer = nameOf(number);

      return (number === 0) === (order.length === 0) && (number === 0 || writer)
        ? { case: "order", order, writer }
        : null;
    }

    case "point": {
      const { point = null, writer: number } = kind.value;
      const writer = nameOf(number);

      return (number === 0) === (point === null) && (number === 0 || writer)
        ? { case: "point", point, writer }
        : null;
    }

    case "field": {
      const { name, value, writer: number } = kind.value;
      const writer = nameOf(number);

      if (!value || !writer) {
        return !value && number === 0 ? { case: "field", name, before: null } : null;
      }

      return { case: "field", name, before: { value, writer } };
    }

    case "unknown":
      return null;
  }
};

const nobody: Author = { id: "" };

/** The same part with other items. It has the right list of writers for them. */
export const repack = (
  part: ReadPart,
  change: (items: ReadonlyArray<Item>) => ReadonlyArray<Item> | null,
): SnapshotPart | null => {
  const { items: old, ...about } = part;
  const items = change(old);

  return items && packPart(items, about);
};

export interface GivenPart {
  readonly part: Uint8Array;
  readonly more: boolean;
}

export const partsOfCopy = (copy: Copy): ReadonlyArray<GivenPart> =>
  cutItems(itemsIn(copy)).map((items, number, all) => {
    const more = number + 1 < all.length;
    const about = { position: copy.head, forgottenRun: copy.forgottenRun };
    const encoded = encodeSnapshotPart(packPart(items, { ...about, number, more }));

    if (!encoded.ok || encoded.bytes.length > maxBytes.snapshotPart) {
      throw new Error("the model made a part that the schema refuses");
    }

    return { part: encoded.bytes, more };
  });

export interface ReadPart {
  readonly position: number;
  readonly number: number;
  readonly more: boolean;
  readonly forgottenRun: number;
  /** A client or a run that goes on from the part before has its head here again. */
  readonly items: ReadonlyArray<Item>;
}

const stages: ReadonlySet<number> = new Set([RunStage.open, RunStage.ended, RunStage.undone]);

/** Null when the part cannot be read. */
export const readPart = (bytes: Uint8Array): ReadPart | null => {
  const decoded = decodeSnapshotPart(bytes);

  if (!decoded.ok || decoded.value.format !== formatOfParts || hasUnknownPart(decoded.value)) {
    return null;
  }

  const { position, number, more, forgottenRun, writers, ...lists } = decoded.value;
  const { objects, deletedIds, clients, ends, runs } = lists;
  const isEmpty = [objects, deletedIds, clients, ends, runs].every(({ length }) => length === 0);

  if (isEmpty && (more || number !== 0)) {
    return null;
  }

  const named = (writer: number): Author | undefined => writers[writer - 1];
  const items: Array<Item> = [];

  for (const { fields, placeWriter: placeBy, pointWriter: pointBy, ...rest } of objects) {
    const placed = fields.flatMap(({ writer, ...field }) => {
      const author = named(writer);

      return author ? [{ ...field, writer: plainAuthor(author) }] : [];
    });

    const placeWriter = named(placeBy);
    const pointWriter = named(pointBy);

    if (placed.length < fields.length || !placeWriter || !pointWriter) {
      return null;
    }

    items.push({
      ...rest,
      tag: "object",
      fields: placed,
      placeWriter: plainAuthor(placeWriter),
      pointWriter: plainAuthor(pointWriter),
    });
  }

  items.push(...deletedIds.map((id): Item => ({ tag: "deleted", id })));

  for (const { clientId, floor, saved } of clients) {
    if (saved.length === 0) {
      return null;
    }

    items.push(
      { tag: "client", clientId, floor },
      ...saved.map((one): Item => ({ tag: "saved", clientId, ...one })),
    );
  }

  for (const { personId, position: at } of ends) {
    items.push({ tag: "end", personId, position: at });
  }

  for (const { author: at, earlier, ...run } of runs) {
    const author = named(at);

    if (!author || !stages.has(run.stage)) {
      return null;
    }

    items.push({ tag: "run", author: plainAuthor(author), ...run });

    const empty = new Map<string, "order" | "point">();

    for (const one of earlier) {
      const what = readKnown(one, writers);

      if (!what) {
        return null;
      }

      if ((what.case === "order" || what.case === "point") && !what.writer) {
        const other = empty.get(one.objectId);

        if (other && other !== what.case) {
          return null;
        }

        empty.set(one.objectId, what.case);
      }

      items.push({ tag: "earlier", run: runOf(author), objectId: one.objectId, what });
    }
  }

  const about = { position, number, more, forgottenRun };
  const right = packPart(items, about);

  return same(right.writers, writers.map(plainAuthor)) && same(right, decoded.value)
    ? { ...about, items }
    : null;
};

const added = (head: Item | undefined, { items }: ReadPart): ReadonlyArray<Item> | null => {
  const [first, second] = items;

  return head && same(first, head) && isInner(second) ? items.slice(1) : null;
};

const headOf = (items: ReadonlyArray<Item>): Head | undefined => items.findLast(isHead);

const ranks = { object: 0, deleted: 1, client: 2, saved: 2, end: 3, run: 4, earlier: 4 } as const;

const padded = (number: number): string => String(number).padStart(16, "0");

const keyOf = (item: Item): ReadonlyArray<string> => {
  switch (item.tag) {
    case "object":
    case "deleted":
      return [item.id];
    case "client":
      return [item.clientId, ""];
    case "saved":
      return [item.clientId, padded(item.number)];
    case "end":
      return [item.personId];
    case "run":
      return [padded(runOf(item.author)), "", "", ""];
    case "earlier": {
      const { run, objectId, what } = item;
      const name = what.case === "field" ? what.name : "";

      return [padded(run), objectId, String(kinds.indexOf(what.case)), name];
    }
  }
};

const isAfter = (a: Item, b: Item): boolean => {
  if (ranks[a.tag] !== ranks[b.tag]) {
    return ranks[a.tag] < ranks[b.tag];
  }

  const others = keyOf(b);
  const orders = keyOf(a).map((key, at) => byBytes(key, others[at] ?? ""));

  return (orders.find((order) => order !== 0) ?? 0) < 0;
};

const isAscending = (names: ReadonlyArray<string>): boolean =>
  names.every((name, at) => at === 0 || byBytes(names[at - 1] ?? "", name) < 0);

const isKept = (run: Head | undefined): boolean =>
  run?.tag === "run" && run.stage !== RunStage.undone && !run.tooOld;

const isRightRun = (
  { author, stage, closedAt, tooOld, undoSize, undoItems }: Of<"run">,
  last: number,
): boolean => {
  const run = runOf(author);
  const isWithoutValues = stage === RunStage.undone || tooOld;
  const isRightSize = !isWithoutValues || (undoSize === 0 && undoItems === 0);

  if (run < 1 || run > last || !isRightSize) {
    return false;
  }

  return stage === RunStage.open
    ? closedAt === 0 && !tooOld
    : closedAt > run && closedAt <= last && !(stage === RunStage.undone && tooOld);
};

const isRightKnown = (
  { objectId, what, run }: Of<"earlier">,
  author: Author,
  last: number,
): boolean => {
  const isPlace = (position: number): boolean => position > run && position <= last;
  const isRun = (writer: Author | null): boolean => writer !== null && sameAuthor(writer, author);

  switch (what.case) {
    case "made":
      return true;
    case "object": {
      const { id, fields } = what.object;

      return (
        id === objectId &&
        isAscending(fields.map(({ name }) => name)) &&
        !isTooLarge({ ...what.object, id })
      );
    }

    case "ancestors":
      return isPlace(what.at);
    case "move":
      return isPlace(what.movedAt) && !(isRun(what.placeWriter) && isRun(what.pointWriter));
    case "order":
    case "point":
      return !isRun(what.writer);
    case "field":
      return !isRun(what.before?.writer ?? null);
  }
};

const isOfDeleted = ({ what }: Of<"earlier">): boolean =>
  what.case === "object" || what.case === "ancestors";

const fitsBeside = ({ run, objectId, what }: Of<"earlier">, before: Item | undefined): boolean => {
  if (before?.tag !== "earlier" || before.run !== run || before.objectId !== objectId) {
    return true;
  }

  if (what.case !== "order" && what.case !== "point") {
    return true;
  }

  return (
    before.what.case !== "move" &&
    !(before.what.case === "order" && !before.what.writer && !what.writer)
  );
};

const isRightRecord = (
  { undoSize, undoItems }: Of<"run">,
  run: Run,
  deleted: ReadonlySet<string>,
): boolean => {
  const size = sizeOfRun(run);

  if (isAboveLimit(size) || size.bytes !== undoSize || size.items !== undoItems) {
    return false;
  }

  return [...(run.wrote ?? [])].every(([id, { deleted: gone, home, order, point }]) => {
    const isBothWritten = order === onlyWritten && point === onlyWritten;
    const isHalf = order === onlyWritten || point === onlyWritten;

    return (
      (!gone || deleted.has(id)) &&
      !(home && (order || point)) &&
      !isBothWritten &&
      !(isHalf && !(order && point))
    );
  });
};

const idsIn = (items: ReadonlyArray<Item>): ReadonlySet<string> =>
  new Set(
    items.flatMap((item) => (item.tag === "object" || item.tag === "deleted" ? [item.id] : [])),
  );

const areRight = (
  known: ReadonlyArray<Item>,
  items: ReadonlyArray<Item>,
  last: number,
): boolean => {
  const isPlace = (position: number): boolean => position >= 1 && position <= last;
  const all = items.some(({ tag }) => tag === "deleted") ? [...known, ...items] : [];
  const ids = new Set(all.flatMap((item) => (item.tag === "object" ? [item.id] : [])));

  const there = items.some(({ tag }) => tag === "earlier")
    ? idsIn([...known, ...items])
    : new Set();

  const gone = items.some(({ tag }) => tag === "earlier" || tag === "run")
    ? new Set([...known, ...items].flatMap((item) => (item.tag === "deleted" ? [item.id] : [])))
    : new Set<string>();

  let head = headOf(known);
  let before = known.at(-1);

  const earlier =
    head?.tag === "run" && items.some(({ tag }) => tag === "run")
      ? known.slice(known.lastIndexOf(head) + 1).filter((one) => one.tag === "earlier")
      : [];

  const isRight = (item: Item): boolean => {
    switch (item.tag) {
      case "object":
        return (
          (item.gonePosition === 0 || isPlace(item.gonePosition)) &&
          isPlace(item.placePosition) &&
          isPlace(item.pointPosition) &&
          item.fields.every(({ position }) => isPlace(position)) &&
          isAscending(item.fields.map(({ name }) => name)) &&
          !isTooLarge(item)
        );
      case "deleted":
        return !ids.has(item.id);
      case "client":
        return true;
      case "saved":
        return head?.tag === "client" && item.number >= head.floor && isPlace(item.position);
      case "end":
        return isPlace(item.position);
      case "run":
        return isRightRun(item, last);
      case "earlier":
        return (
          head?.tag === "run" &&
          isKept(head) &&
          there.has(item.objectId) &&
          isRightKnown(item, head.author, last) &&
          (!isOfDeleted(item) || gone.has(item.objectId)) &&
          fitsBeside(item, before)
        );
    }
  };

  for (const item of items) {
    if (item.tag === "run" && head?.tag === "run") {
      if (!readRun(head, earlier, gone)) {
        return false;
      }

      earlier.length = 0;
    }

    if (item.tag === "earlier") {
      earlier.push(item);
    }

    head = isHead(item) ? item : head;

    if ((before && !isAfter(before, item)) || !isRight(item)) {
      return false;
    }

    before = item;
  }

  return true;
};

const stateOf = ({ stage, closedAt: position }: Of<"run">): Run["state"] => {
  if (stage === RunStage.open) {
    return { tag: "open" };
  }

  return { tag: stage === RunStage.undone ? "undone" : "ended", position };
};

const homeOf = ({ case: _, ...home }: { readonly case: "move" } & Home): Home => home;

const wroteOf = (known: ReadonlyArray<Known>): Wrote | null => {
  const find = <T extends Known["case"]>(wanted: T) =>
    known.find((one): one is Extract<Known, { readonly case: T }> => one.case === wanted);

  const object = find("object")?.object;
  const above = find("ancestors");
  const move = find("move");
  const order = find("order");
  const point = find("point");

  if ((object === undefined) !== (above === undefined)) {
    return null;
  }

  return {
    made: find("made") !== undefined,
    deleted:
      object && above
        ? { object, ancestors: above.ancestors, at: above.at, change: above.change }
        : null,
    home: move ? homeOf(move) : null,
    order: order
      ? order.writer
        ? { order: order.order, writer: order.writer }
        : onlyWritten
      : null,
    point: point
      ? point.point && point.writer
        ? { point: point.point, writer: point.writer }
        : onlyWritten
      : null,
    fields: new Map(
      known.flatMap((one) => (one.case === "field" ? [[one.name, one.before] as const] : [])),
    ),
  };
};

/** The size that a run with these earlier values has. Null when they are no record. */
export const sizeOfItems = (
  { author }: Of<"run">,
  items: ReadonlyArray<Of<"earlier">>,
): Size | null => {
  const wrote = recordOf(items);

  return wrote && sizeOfRun({ author, state: { tag: "open" }, wrote });
};

const recordOf = (items: ReadonlyArray<Of<"earlier">>): ReadonlyMap<string, Wrote> | null => {
  const known = new Map<string, Array<Known>>();
  const wrote = new Map<string, Wrote>();

  for (const { objectId, what } of items) {
    known.set(objectId, [...(known.get(objectId) ?? []), what]);
  }

  for (const [id, all] of known) {
    const right = wroteOf(all);

    if (!right) {
      return null;
    }

    wrote.set(id, right);
  }

  return wrote;
};

const readRun = (
  one: Of<"run">,
  items: ReadonlyArray<Of<"earlier">>,
  deleted: ReadonlySet<string>,
): Run | null => {
  const wrote = recordOf(items);

  if (!wrote) {
    return null;
  }

  const run = { author: one.author, state: stateOf(one), wrote: one.tooOld ? null : wrote };

  return isRightRecord(one, run, deleted) ? run : null;
};

const areClosingsRight = (
  heads: ReadonlyArray<Of<"run">>,
  ends: ReadonlyMap<string, number>,
): boolean => {
  const closed = Map.groupBy(
    heads.filter(({ stage }) => stage !== RunStage.open),
    ({ closedAt }) => closedAt,
  );

  const isEndOfAccess = (position: number, runs: ReadonlyArray<Of<"run">>): boolean => {
    const personId = runs[0]?.author.agent?.personId ?? "";

    return (
      (ends.get(personId) ?? 0) >= position &&
      runs.every(
        ({ author, stage }) => stage === RunStage.ended && author.agent?.personId === personId,
      )
    );
  };

  const count = [...closed.values()].reduce((sum, runs) => sum + runs.length, 0);

  return (
    count <= mostClosedRuns &&
    [...closed].every(([position, runs]) => runs.length === 1 || isEndOfAccess(position, runs))
  );
};

const copyOf = (
  items: ReadonlyArray<Item>,
  { position: head, forgottenRun }: Pick<ReadPart, "position" | "forgottenRun">,
): Copy | null => {
  const objects = new Map<string, HeldObject>();
  const deleted = new Set<string>();
  const clients = new Map<string, Client>();
  const ends = new Map<string, number>();
  const runs = new Map<number, Run>();
  const heads: Array<Of<"run">> = [];
  const known = new Map<number, Array<Of<"earlier">>>();
  let settled = new Map<number, Settled>();

  for (const item of items) {
    switch (item.tag) {
      case "object": {
        const fields = new Map(
          item.fields.map(({ name, value, writer, position }): [string, Held] => [
            name,
            { value, writer, at: position },
          ]),
        );

        const { type, place, placeWriter, point, pointWriter } = item;
        const { gonePosition: goneAt, placePosition: placeAt, pointPosition: pointAt } = item;
        const tree = { place, placeWriter, placeAt, point, pointWriter, pointAt };
        objects.set(item.id, { type, ...tree, fields, goneAt });
        break;
      }

      case "deleted":
        deleted.add(item.id);
        break;
      case "client":
        settled = new Map();
        clients.set(item.clientId, { floor: item.floor, settled });
        break;
      case "saved": {
        const { number, digest, position } = item;
        settled.set(number, { digest, outcome: { case: "saved", value: { position } }, turn: 0 });
        break;
      }

      case "end":
        ends.set(item.personId, item.position);
        break;
      case "run":
        heads.push(item);
        known.set(runOf(item.author), []);
        break;
      case "earlier":
        known.get(item.run)?.push(item);
    }
  }

  for (const one of heads) {
    const run = readRun(one, known.get(runOf(one.author)) ?? [], deleted);

    if (!run) {
      return null;
    }

    runs.set(runOf(one.author), run);
  }

  return areClosingsRight(heads, ends)
    ? { head, document: { objects, deleted }, clients, ends, runs, forgottenRun, turns: 0 }
    : null;
};

/** The parts that a core has got so far. */
export interface Opening {
  readonly position: number;
  readonly forgottenRun: number;
  readonly next: number;
  readonly items: ReadonlyArray<Item>;
}

/** Null when the part does not fit. */
export const openWith = (before: Opening | null, part: ReadPart): Opening | Copy | null => {
  const { position, number, more, items, forgottenRun } = part;
  const old = number === 0 ? null : before;

  if (
    number !== 0 &&
    (old?.next !== number || old.position !== position || old.forgottenRun !== forgottenRun)
  ) {
    return null;
  }

  const known = old?.items ?? [];
  const next = added(headOf(known), part) ?? items;

  if (!areRight(known, next, position)) {
    return null;
  }

  const all = [...known, ...next];

  if (more) {
    return { position, forgottenRun, next: number + 1, items: all };
  }

  return isTree(all.filter((item) => item.tag === "object")) ? copyOf(all, part) : null;
};

export interface Comparing {
  readonly expected: ReadonlyArray<Item>;
  readonly next: number;
  /** How many of them the parts before had. */
  readonly passed: number;
}

/** Null when the part is not equal. */
export const compareWith = (
  { expected, next, passed }: Comparing,
  { head, forgottenRun }: Pick<Copy, "head" | "forgottenRun">,
  part: ReadPart,
): Comparing | null => {
  const isCut = isInner(expected[passed]);
  const items = isCut ? added(headOf(expected.slice(0, passed)), part) : part.items;

  if (!items || part.position !== head || part.forgottenRun !== forgottenRun) {
    return null;
  }

  const until = passed + items.length;
  const isEnd = until === expected.length;

  return same(expected.slice(passed, until), items) && isEnd !== part.more
    ? { expected, next: next + 1, passed: until }
    : null;
};
