import { isTooLarge, isTree } from "./document.ts";
import type { Held, HeldObject } from "./document.ts";
import { decodeSnapshotPart, encodeSnapshotPart, maxBytes, RunStage } from "./messages.ts";
import type { Author, Place, Point, SnapshotPart, Value } from "./messages.ts";
import type { Client, Copy } from "./model.ts";
import type { Earlier, Run } from "./runs.ts";
import { hasUnknownPart } from "./unknown.ts";
import { byBytes, same } from "./values.ts";
import { plainAuthor, Writers } from "./writers.ts";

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
      readonly undoneAt: number;
      readonly beyondFields: boolean;
    }
  | {
      readonly tag: "earlier";
      readonly run: number;
      readonly objectId: string;
      readonly name: string;
      readonly before: { readonly value: Value; readonly writer: Author } | null;
    };

const formatOfParts = 1;

const runOf = (author: Author): number => author.agent?.run ?? 0;

const inOrder = <T>(map: ReadonlyMap<string, T>): ReadonlyArray<readonly [string, T]> =>
  [...map].toSorted(([a], [b]) => byBytes(a, b));

const itemsOfRun = ({ author, state, beyondFields, wrote }: Run): ReadonlyArray<Item> => {
  const isUndone = state.tag === "undone";

  const head: Item = {
    tag: "run",
    author,
    stage: RunStage[state.tag],
    undoneAt: isUndone ? state.position : 0,
    beyondFields: beyondFields && !isUndone,
  };

  if (isUndone || beyondFields) {
    return [head];
  }

  const earlier = inOrder(wrote).flatMap(([objectId, fields]) =>
    inOrder(fields).map(([name, before]): Item => ({
      tag: "earlier",
      run: runOf(author),
      objectId,
      name,
      before,
    })),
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

type Of<T extends Item["tag"]> = Extract<Item, { readonly tag: T }>;

type Head = Of<"client" | "run">;

type Inner = Of<"saved" | "earlier">;

const isInner = (item: Item | undefined): item is Inner =>
  item?.tag === "saved" || item?.tag === "earlier";

const isHead = (item: Item): item is Head => item.tag === "client" || item.tag === "run";

const sizeOf = (item: Item): number => {
  if (item.tag === "object") {
    return JSON.stringify(item).length;
  }

  const value = item.tag === "earlier" ? JSON.stringify(item.before).length : 0;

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
  about: Pick<SnapshotPart, "position" | "number" | "more">,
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
        const { author, stage, undoneAt, beyondFields } = item;
        earlier = [];
        runs.push({ author: writers.numberOf(author), stage, undoneAt, beyondFields, earlier });
        break;
      }

      case "earlier": {
        const { objectId, name, before } = item;

        earlier.push(
          before
            ? { objectId, name, value: before.value, writer: writers.numberOf(before.writer) }
            : { objectId, name, writer: 0 },
        );
      }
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

/** The same part with other items. It has the right list of writers for them. */
export const repack = (
  part: ReadPart,
  change: (items: ReadonlyArray<Item>) => ReadonlyArray<Item> | null,
): SnapshotPart | null => {
  const { position, number, more } = part;
  const items = change(part.items);

  return items && packPart(items, { position, number, more });
};

export interface GivenPart {
  readonly part: Uint8Array;
  readonly more: boolean;
}

export const partsOfCopy = (copy: Copy): ReadonlyArray<GivenPart> =>
  cutItems(itemsIn(copy)).map((items, number, all) => {
    const more = number + 1 < all.length;
    const encoded = encodeSnapshotPart(packPart(items, { position: copy.head, number, more }));

    if (!encoded.ok || encoded.bytes.length > maxBytes.snapshotPart) {
      throw new Error("the model made a part that the schema refuses");
    }

    return { part: encoded.bytes, more };
  });

export interface ReadPart {
  readonly position: number;
  readonly number: number;
  readonly more: boolean;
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

  const { position, number, more, writers, objects, deletedIds, clients, ends, runs } =
    decoded.value;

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

  for (const { author: at, stage, undoneAt, beyondFields, earlier } of runs) {
    const author = named(at);

    if (!author || !stages.has(stage)) {
      return null;
    }

    items.push({ tag: "run", author: plainAuthor(author), stage, undoneAt, beyondFields });

    for (const { objectId, name, value, writer } of earlier) {
      const by = named(writer);

      if ((value === undefined) !== (writer === 0) || (writer !== 0 && !by)) {
        return null;
      }

      const before = value && by ? { value, writer: plainAuthor(by) } : null;
      items.push({ tag: "earlier", run: runOf(author), objectId, name, before });
    }
  }

  const right = packPart(items, { position, number, more });

  return same(right.writers, writers.map(plainAuthor)) && same(right, decoded.value)
    ? { position, number, more, items }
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
      return [padded(runOf(item.author)), "", ""];
    case "earlier":
      return [padded(item.run), item.objectId, item.name];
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
  run?.tag === "run" && run.stage !== RunStage.undone && !run.beyondFields;

const isRightRun = (
  { author, stage, undoneAt, beyondFields }: Of<"run">,
  last: number,
): boolean => {
  const run = runOf(author);

  if (run < 1 || run > last) {
    return false;
  }

  return stage === RunStage.undone
    ? undoneAt > run && undoneAt <= last && !beyondFields
    : undoneAt === 0;
};

const areRight = (
  known: ReadonlyArray<Item>,
  items: ReadonlyArray<Item>,
  last: number,
): boolean => {
  const isPlace = (position: number): boolean => position >= 1 && position <= last;
  const all = items.some(({ tag }) => tag === "deleted") ? [...known, ...items] : [];
  const ids = new Set(all.flatMap((item) => (item.tag === "object" ? [item.id] : [])));
  let head = headOf(known);
  let before = known.at(-1);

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
        return isKept(head);
    }
  };

  for (const item of items) {
    head = isHead(item) ? item : head;

    if ((before && !isAfter(before, item)) || !isRight(item)) {
      return false;
    }

    before = item;
  }

  return true;
};

const stateOf = ({ stage, undoneAt }: Of<"run">): Run["state"] => {
  if (stage === RunStage.undone) {
    return { tag: "undone", position: undoneAt };
  }

  return { tag: stage === RunStage.open ? "open" : "ended" };
};

const copyOf = (items: ReadonlyArray<Item>, head: number): Copy => {
  const objects = new Map<string, HeldObject>();
  const deleted = new Set<string>();
  const clients = new Map<string, Client>();
  const ends = new Map<string, number>();
  const runs = new Map<number, Run>();
  let settled = new Map<number, Settled>();
  let wrote = new Map<string, Map<string, Earlier>>();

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
      case "run": {
        const { author, beyondFields } = item;
        wrote = new Map();
        runs.set(runOf(author), { author, state: stateOf(item), beyondFields, wrote });
        break;
      }

      case "earlier": {
        const fields = wrote.get(item.objectId) ?? new Map<string, Earlier>();
        wrote.set(item.objectId, fields.set(item.name, item.before));
      }
    }
  }

  return { head, document: { objects, deleted }, clients, ends, runs, turns: 0 };
};

/** The parts that a core has got so far. */
export interface Opening {
  readonly position: number;
  readonly next: number;
  readonly items: ReadonlyArray<Item>;
}

/** Null when the part does not fit. */
export const openWith = (before: Opening | null, part: ReadPart): Opening | Copy | null => {
  const { position, number, more, items } = part;
  const old = number === 0 ? null : before;

  if (number !== 0 && (old?.next !== number || old.position !== position)) {
    return null;
  }

  const known = old?.items ?? [];
  const next = added(headOf(known), part) ?? items;

  if (!areRight(known, next, position)) {
    return null;
  }

  const all = [...known, ...next];

  if (more) {
    return { position, next: number + 1, items: all };
  }

  return isTree(all.filter((item) => item.tag === "object")) ? copyOf(all, position) : null;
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
  head: number,
  part: ReadPart,
): Comparing | null => {
  const isCut = isInner(expected[passed]);
  const items = isCut ? added(headOf(expected.slice(0, passed)), part) : part.items;

  if (!items || part.position !== head) {
    return null;
  }

  const until = passed + items.length;
  const isEnd = until === expected.length;

  return same(expected.slice(passed, until), items) && isEnd !== part.more
    ? { expected, next: next + 1, passed: until }
    : null;
};
