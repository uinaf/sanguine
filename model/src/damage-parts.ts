import { boolean, custom, is, number, object, parse, string } from "valibot";

import { strangeField, unknownValue } from "./damage.ts";
import { encodeSnapshotPart, maxCount, maxLevels, RunStage } from "./messages.ts";
import type { Author, SnapshotPart, Value } from "./messages.ts";
import { readPart, repack, sizeOfItems } from "./snapshot.ts";
import type { Item, ReadPart } from "./snapshot.ts";
import { byBytes, isBytes, isList, isRecord, nothing, partsOf, same, valueOf } from "./values.ts";
import type { Part } from "./values.ts";
import { Writers } from "./writers.ts";

type Parts = ReadonlyArray<Uint8Array>;

type Items = ReadonlyArray<Item>;

const swap = (writer: number): number => (writer === 1 ? 2 : writer === 2 ? 1 : writer);

const nobody: Author = { id: "nobody wrote this" };

const encoded = (part: SnapshotPart): Uint8Array | null => {
  const result = encodeSnapshotPart(part);

  return result.ok ? result.bytes : null;
};

const messageOf = (bytes: Uint8Array): SnapshotPart => {
  const part = readPart(bytes);
  const message = part && repack(part, (items) => items);

  if (!message) {
    throw new Error("only a good part can be damaged");
  }

  return message;
};

const firstOf = (
  parts: Parts,
  change: (part: SnapshotPart, at: number) => SnapshotPart | null,
): Parts | null => {
  for (const [at, bytes] of parts.entries()) {
    const next = change(messageOf(bytes), at);
    const damaged = next && encoded(next);

    if (damaged) {
      return parts.with(at, damaged);
    }
  }

  return null;
};

const inItems =
  (change: (items: Items) => Items | null) =>
  (parts: Parts): Parts | null => {
    for (const [at, bytes] of parts.entries()) {
      const part = readPart(bytes);
      const next = part && repack(part, change);
      const damaged = next && encoded(next);

      if (damaged) {
        return parts.with(at, damaged);
      }
    }

    return null;
  };

type Tag = Item["tag"];

type Of<T extends Tag> = Extract<Item, { readonly tag: T }>;

const isA =
  <T extends Tag>(tag: T) =>
  (item: Item): item is Of<T> =>
    item.tag === tag;

const groupsOf = (items: Items): ReadonlyArray<Items> => {
  const groups: Array<Array<Item>> = [];

  for (const item of items) {
    const last = groups.at(-1);

    if (last && (item.tag === "saved" || item.tag === "earlier")) {
      last.push(item);
    } else {
      groups.push([item]);
    }
  }

  return groups;
};

const swapped = (tag: Tag) =>
  inItems((items) => {
    const groups = groupsOf(items);
    const at = groups.findIndex(([a], i) => a?.tag === tag && groups[i + 1]?.[0]?.tag === tag);
    const [first, second] = groups.slice(at, at + 2);

    return at >= 0 && first && second ? groups.toSpliced(at, 2, second, first).flat() : null;
  });

const twice = (tag: Tag) =>
  inItems((items) => {
    const groups = groupsOf(items);
    const found = groups.find(([first]) => first?.tag === tag);

    return found ? groups.flatMap((one) => (one === found ? [one, one] : [one])).flat() : null;
  });

const innerSwapped = (tag: "saved" | "earlier") =>
  inItems((items) => {
    const at = items.findIndex((item, i) => item.tag === tag && items[i + 1]?.tag === tag);
    const [first, second] = items.slice(at, at + 2);

    return at >= 0 && first && second ? items.toSpliced(at, 2, second, first) : null;
  });

const innerTwice = (tag: "saved" | "earlier") =>
  inItems((items) => {
    const at = items.findIndex((item) => item.tag === tag);
    const found = items[at];

    return found ? items.toSpliced(at, 0, found) : null;
  });

const changed = <T extends Tag>(tag: T, change: (item: Of<T>, items: Items) => Item | null) =>
  inItems((items) => {
    const is = isA(tag);

    for (const [at, item] of items.entries()) {
      const next = is(item) ? change(item, items) : null;

      if (next) {
        return items.with(at, next);
      }
    }

    return null;
  });

const renumbered = (bytes: Uint8Array, by: number): Uint8Array | null => {
  const part = messageOf(bytes);

  return encoded({ ...part, number: part.number + by });
};

const isCutBefore = (before: Uint8Array | undefined, [first]: Items): boolean => {
  const items = (before && readPart(before)?.items) ?? [];
  const head = items.findLast(({ tag }) => tag === "client" || tag === "run");

  return first !== undefined && head !== undefined && same(head, first);
};

const inPieces =
  (cut: (items: Items, goesOn: boolean) => ReadonlyArray<Items> | null) =>
  (parts: Parts): Parts | null => {
    for (const [at, bytes] of parts.entries()) {
      const part = readPart(bytes);
      const pieces = part && cut(part.items, isCutBefore(parts[at - 1], part.items));

      if (!part || !pieces) {
        continue;
      }

      const next = pieces.flatMap((items, piece) => {
        const about = { number: at + piece, more: part.more || piece + 1 < pieces.length };
        const message = repack({ ...part, ...about }, () => items);

        return (message && encoded(message)) ?? [];
      });

      const rest = parts.slice(at + 1).flatMap((one) => renumbered(one, pieces.length - 1) ?? []);

      return [...parts.slice(0, at), ...next, ...rest];
    }

    return null;
  };

type Inner = "client" | "run";

const goesOn = (tag: Inner, second: (head: Item, last: Item) => Items) =>
  inPieces((items) => {
    const groups = groupsOf(items);
    const at = groups.findIndex((group) => group[0]?.tag === tag && group.length > 2);
    const group = groups[at];
    const [head] = group ?? [];
    const last = group?.at(-1);

    return group && head && last
      ? [
          [...groups.slice(0, at).flat(), ...group.slice(0, -1)],
          [...second(head, last), ...groups.slice(at + 1).flat()],
        ]
      : null;
  });

const goesBack = (tag: Inner, by: 1 | 2) =>
  inPieces((items) => {
    const groups = groupsOf(items);
    const at = groups.findIndex((group) => group[0]?.tag === tag && group.length > 2);
    const group = groups[at];
    const [head, ...inner] = group ?? [];
    const again = inner.at(-by);

    return group && head && again
      ? [groups.slice(0, at + 1).flat(), [head, again, ...groups.slice(at + 1).flat()]]
      : null;
  });

const comesBack = (tag: Tag) =>
  inPieces((items) => {
    const groups = groupsOf(items);
    const at = groups.findIndex(([a], i) => a?.tag === tag && groups[i + 1]?.[0]?.tag === tag);
    const back = groups[at];

    return back
      ? [groups.slice(0, at + 2).flat(), [...back, ...groups.slice(at + 2).flat()]]
      : null;
  });

const beforeItsFirst = (tag: Inner) =>
  inPieces((items, goesOn) => {
    const groups = groupsOf(items);

    const at = groups.findIndex(
      (group, place) => group[0]?.tag === tag && group.length > 1 && !(goesOn && place === 0),
    );

    const group = groups[at];
    const [head] = group ?? [];

    return group && head
      ? [
          [...groups.slice(0, at).flat(), head],
          [...group, ...groups.slice(at + 1).flat()],
        ]
      : null;
  });

const runAgain = (wanted: (run: Of<"run">) => boolean, more: (run: Of<"run">) => Items) =>
  inPieces((items) => {
    const groups = groupsOf(items);

    const at = groups.findIndex(
      ([run, ...inner]) => run?.tag === "run" && inner.length === 0 && wanted(run),
    );

    const run = groups[at]?.[0];

    return run?.tag === "run"
      ? [groups.slice(0, at + 1).flat(), [run, ...more(run), ...groups.slice(at + 1).flat()]]
      : null;
  });

const mostPieces = 40;

const cuts = {
  run_before_its_first_value: beforeItsFirst("run"),
  run_between_two_values: goesOn("run", (head, last) => [head, last]),
  client_between_two_numbers: goesOn("client", (head, last) => [head, last]),
  at_every_place: inPieces((items, goesOn) => {
    const pieces: Array<Items> = [];
    let head: ReadonlyArray<Item> = [];

    for (const [at, item] of items.entries()) {
      const isInner = item.tag === "saved" || item.tag === "earlier";
      const last = pieces.at(-1) ?? [];
      const isFirst = items[at - 1]?.tag === "client" || (goesOn && at === 1);
      const mustStay = isInner && isFirst;
      head = isInner ? head : [item];

      if (mustStay || pieces.length === mostPieces) {
        pieces[pieces.length - 1] = [...last, item];
      } else {
        pieces.push(isInner ? [...head, item] : [item]);
      }
    }

    return pieces.length > 1 ? pieces : null;
  }),
} satisfies Readonly<Record<string, (parts: Parts) => Parts | null>>;

export type Cut = keyof typeof cuts;

export const cutNames = Object.keys(cuts).filter((name): name is Cut => name in cuts);

/** The same parts when this snapshot has nothing to cut in this way. */
export const recut = (parts: Parts, name: Cut): Parts => cuts[name](parts) ?? parts;

const nothingBefore = ({ author }: Of<"run">): Item => ({
  tag: "earlier",
  run: author.agent?.run ?? 0,
  objectId: "~",
  what: { case: "field", name: "x", before: null },
});

const above = 2 ** 40;

const lastId = (at: number): string => `\u{10ffff}${String(at).padStart(2, "0")}`;

type Kind = SnapshotPart["runs"][number]["earlier"][number];

const withWriters = (one: Kind, to: (writer: number) => number): Kind => {
  const { kind } = one;

  switch (kind.case) {
    case "object": {
      const fields = kind.value.fields.map((field) => ({ ...field, writer: to(field.writer) }));
      const placeWriter = to(kind.value.placeWriter);
      const pointWriter = to(kind.value.pointWriter);
      const value = { ...kind.value, fields, placeWriter, pointWriter };

      return { ...one, kind: { case: "object", value } };
    }

    case "move": {
      const placeWriter = to(kind.value.placeWriter);
      const pointWriter = to(kind.value.pointWriter);

      return { ...one, kind: { case: "move", value: { ...kind.value, placeWriter, pointWriter } } };
    }

    case "order": {
      const writer = to(kind.value.writer);

      return { ...one, kind: { case: "order", value: { ...kind.value, writer } } };
    }

    case "point": {
      const writer = to(kind.value.writer);

      return { ...one, kind: { case: "point", value: { ...kind.value, writer } } };
    }

    case "field": {
      const writer = to(kind.value.writer);

      return { ...one, kind: { case: "field", value: { ...kind.value, writer } } };
    }

    case "made":
    case "ancestors":
    case "unknown":
      return one;
  }
};

const authorAt = (items: Items, at: number): Author =>
  items.slice(0, at).findLast(isA("run"))?.author ?? nobody;

type OtherEarlier = (one: Of<"earlier">, author: Author) => Item | null;

const resized = (parts: Parts): Parts => {
  const inner = new Map<number, Array<Of<"earlier">>>();

  for (const item of parts.flatMap((bytes) => readPart(bytes)?.items ?? [])) {
    if (item.tag === "earlier") {
      inner.set(item.run, [...(inner.get(item.run) ?? []), item]);
    }
  }

  const right = (items: Items): Items =>
    items.map((item) => {
      if (item.tag !== "run" || item.stage === RunStage.undone || item.tooOld) {
        return item;
      }

      const size = sizeOfItems(item, inner.get(item.author.agent?.run ?? 0) ?? []);

      return size ? { ...item, undoSize: size.bytes, undoItems: size.items } : item;
    });

  return parts.map((bytes) => {
    const part = readPart(bytes);
    const next = part && repack(part, right);

    return (next && encoded(next)) ?? bytes;
  });
};

const inRecords = (change: (items: Items) => Items | null) => (parts: Parts) => {
  const next = inItems(change)(parts);

  return next && resized(next);
};

const earlierAt = (change: (items: Items, at: number, next: Item) => Items, other: OtherEarlier) =>
  inRecords((items) => {
    for (const [at, item] of items.entries()) {
      const next = item.tag === "earlier" ? other(item, authorAt(items, at)) : null;

      if (next) {
        return change(items, at, next);
      }
    }

    return null;
  });

const earlierAs = (other: OtherEarlier) =>
  earlierAt((items, at, next) => items.with(at, next), other);

const earlierWith = (other: OtherEarlier) =>
  earlierAt((items, at, next) => items.toSpliced(at + 1, 0, next), other);

const withoutEarlier = (wanted: Of<"earlier">["what"]["case"]) =>
  inRecords((items) => {
    const at = items.findIndex((item) => item.tag === "earlier" && item.what.case === wanted);

    return at === -1 ? null : items.toSpliced(at, 1);
  });

const closedTogether = (parts: Parts): Of<"run"> | undefined => {
  const items = parts.flatMap((bytes) => readPart(bytes)?.items ?? []);
  const closed = items.filter(isA("run")).filter(({ closedAt }) => closedAt > 0);

  return closed.find(
    ({ author, closedAt }) =>
      !items.some((item) => item.tag === "earlier" && item.run === author.agent?.run) &&
      closed.some(
        (other) => other.closedAt === closedAt && other.author.agent?.run !== author.agent?.run,
      ),
  );
};

const togetherAs =
  (other: (run: Of<"run">) => Item) =>
  (parts: Parts): Parts | null => {
    const run = closedTogether(parts);

    return run
      ? changed("run", (item) => (same(item.author, run.author) ? other(item) : null))(parts)
      : null;
  };

const withoutItsEnd =
  (other: (end: Of<"access">, run: Of<"run">) => Items) =>
  (parts: Parts): Parts | null => {
    const run = closedTogether(parts);

    return run
      ? inItems((items) => {
          const at = items.findIndex(
            (item) => item.tag === "access" && item.personId === run.author.agent?.personId,
          );

          const end = items[at];

          return end?.tag === "access" ? items.toSpliced(at, 1, ...other(end, run)) : null;
        })(parts)
      : null;
  };

const misfits = {
  one_missing: (parts) => (parts.length > 2 ? parts.toSpliced(1, 1) : null),
  first_missing: (parts) => (parts.length > 1 ? parts.slice(1) : null),
  last_missing: (parts) => (parts.length > 1 ? parts.slice(0, -1) : null),
  one_twice: ([first, second, ...rest]) =>
    first && second && rest.length > 0 ? [first, second, second, ...rest] : null,
  cut_short: (parts) => parts.with(-1, (parts.at(-1) ?? new Uint8Array()).slice(0, -1)),
  other_format: (parts) => firstOf(parts, (part) => ({ ...part, format: 1 })),
  other_position: (parts) =>
    firstOf(parts, (part, at) => (at === 0 ? null : { ...part, position: part.position + 1 })),
  position_one_lower: (parts) =>
    parts.some((one) => messageOf(one).position === 0)
      ? null
      : parts.flatMap(
          (one) => encoded({ ...messageOf(one), position: messageOf(one).position - 1 }) ?? [],
        ),
  more_at_the_end: (parts) =>
    parts.flatMap((one) => encoded({ ...messageOf(one), more: true }) ?? []),
  nothing_at_the_end: (parts) => {
    const last = messageOf(parts.at(-1) ?? new Uint8Array());
    const lists = { objects: [], deletedIds: [], clients: [], runs: [] };
    const none = { ...lists, writers: [], lastStops: [], accessEnds: [] };
    const more = encoded({ ...last, more: true });
    const empty = encoded({ ...last, ...none, number: last.number + 1 });

    return more && empty ? [...parts.slice(0, -1), more, empty] : null;
  },
  nothing_at_the_start: inPieces((items) => [[], items]),
  nothing_in_the_middle: inPieces((items) => {
    const [first, ...rest] = groupsOf(items);

    return first && rest.length > 0 ? [first, [], rest.flat()] : null;
  }),
  client_goes_on_with_nothing: goesOn("client", (head) => [head]),
  client_goes_on_with_the_same: goesBack("client", 1),
  client_goes_back: goesBack("client", 2),
  client_goes_on_with_another_floor: goesOn("client", (head, last) => [
    head.tag === "client" ? { ...head, floor: head.floor + 1 } : head,
    last,
  ]),
  client_goes_on_with_another_time: goesOn("client", (head, last) => [
    head.tag === "client" ? { ...head, lastSavedAt: head.lastSavedAt + 1 } : head,
    last,
  ]),
  client_cut_before_its_first_number: beforeItsFirst("client"),
  client_comes_back: comesBack("client"),
  run_goes_on_with_nothing: goesOn("run", (head) => [head]),
  run_goes_on_with_the_same: goesBack("run", 1),
  run_goes_back: goesBack("run", 2),
  run_goes_on_in_another_stage: goesOn("run", (head, last) => [
    head.tag === "run"
      ? { ...head, stage: head.stage === RunStage.open ? RunStage.ended : RunStage.open }
      : head,
    last,
  ]),
  run_again_with_nothing: runAgain(
    ({ stage, tooOld }) => stage !== RunStage.undone && !tooOld,
    () => [],
  ),
  run_cut_before_its_first_and_nothing: inPieces((items) => {
    const groups = groupsOf(items);
    const at = groups.findIndex((group) => group[0]?.tag === "run" && group.length > 1);
    const run = groups[at]?.[0];

    return run
      ? [
          [...groups.slice(0, at).flat(), run],
          [run, ...groups.slice(at + 1).flat()],
        ]
      : null;
  }),
  undone_run_again: runAgain(
    ({ stage }) => stage === RunStage.undone,
    () => [],
  ),
  undone_run_goes_on: runAgain(
    ({ stage }) => stage === RunStage.undone,
    (run) => [nothingBefore(run)],
  ),
  run_goes_on_at_another_end: goesOn("run", (head, last) => [
    head.tag === "run" ? { ...head, closedAt: head.closedAt + 1 } : head,
    last,
  ]),
  run_goes_on_with_another_size: goesOn("run", (head, last) => [
    head.tag === "run" ? { ...head, undoItems: head.undoItems + 1 } : head,
    last,
  ]),
  other_forgotten_run: (parts) =>
    firstOf(parts, (part, at) =>
      at === 0 ? null : { ...part, forgottenRun: part.forgottenRun + 1 },
    ),
  run_comes_back: comesBack("run"),
  object_comes_back: comesBack("object"),
  deleted_comes_back: comesBack("deleted"),
  unknown_field: (parts) => firstOf(parts, (part) => ({ ...part, unknown: strangeField })),
  unknown_field_inside: (parts) =>
    firstOf(parts, ({ clients: [client, ...rest], ...part }) =>
      client ? { ...part, clients: [{ ...client, unknown: strangeField }, ...rest] } : null,
    ),
  unknown_value: changed("object", (object) => {
    const [first, ...rest] = object.fields;

    return first ? { ...object, fields: [{ ...first, value: unknownValue }, ...rest] } : null;
  }),
  unknown_stage: changed("run", (run) => ({ ...run, stage: 9 })),
  writer_more: (parts) =>
    firstOf(parts, (part) => ({ ...part, writers: [...part.writers, nobody] })),
  writer_missing: (parts) =>
    firstOf(parts, (part) =>
      part.writers.length > 0 ? { ...part, writers: part.writers.slice(0, -1) } : null,
    ),
  writer_twice: (parts) =>
    firstOf(parts, (part) => {
      const last = part.objects.at(-1);
      const author = last && part.writers[last.pointWriter - 1];

      return last && author && part.runs.length === 0
        ? {
            ...part,
            objects: part.objects.with(-1, { ...last, pointWriter: part.writers.length + 1 }),
            writers: [...part.writers, author],
          }
        : null;
    }),
  writers_swapped: (parts) =>
    firstOf(parts, (part) => {
      const [first, second, ...rest] = part.writers;

      if (!first || !second) {
        return null;
      }

      return {
        ...part,
        writers: [second, first, ...rest],
        objects: part.objects.map((object) => ({
          ...object,
          fields: object.fields.map((field) => ({ ...field, writer: swap(field.writer) })),
          placeWriter: swap(object.placeWriter),
          pointWriter: swap(object.pointWriter),
        })),
        runs: part.runs.map((run) => ({
          ...run,
          author: swap(run.author),
          earlier: run.earlier.map((one) => withWriters(one, swap)),
        })),
      };
    }),
  objects_swapped: swapped("object"),
  object_twice: twice("object"),
  object_after_the_rest: (parts) => {
    const last = readPart(parts.at(-1) ?? new Uint8Array());
    const object = parts.flatMap((one) => readPart(one)?.items ?? []).find(isA("object"));

    if (!last || !object || last.items.every(isA("object"))) {
      return null;
    }

    const before = repack({ ...last, more: true }, (items) => items);

    const after = repack({ ...last, number: last.number + 1 }, () => [
      { ...object, id: "\u{10ffff}" },
    ]);

    const [first, second] = [before && encoded(before), after && encoded(after)];

    return first && second ? [...parts.slice(0, -1), first, second] : null;
  },
  fields_swapped: changed("object", (object) => {
    const [first, second, ...rest] = object.fields;

    return first && second ? { ...object, fields: [second, first, ...rest] } : null;
  }),
  field_twice: changed("object", (object) => {
    const [first] = object.fields;

    return first ? { ...object, fields: [first, ...object.fields] } : null;
  }),
  field_after_the_snapshot: changed("object", (object) => {
    const [first, ...rest] = object.fields;

    return first ? { ...object, fields: [{ ...first, position: above }, ...rest] } : null;
  }),
  place_after_the_snapshot: changed("object", (object) => ({ ...object, placePosition: above })),
  point_after_the_snapshot: changed("object", (object) => ({ ...object, pointPosition: above })),
  place_writer_missing: (parts) =>
    firstOf(parts, (part) => withObject(part, { placeWriter: part.writers.length + 1 })),
  point_writer_missing: (parts) =>
    firstOf(parts, (part) => withObject(part, { pointWriter: part.writers.length + 1 })),
  parent_missing: changed("object", (object) => ({
    ...object,
    place: { ...object.place, parentId: "~nowhere" },
  })),
  parent_deleted: (parts) => {
    const gone = itemsOf(parts).find(isA("deleted"));

    const object = itemsOf(parts).find(isA("object"));

    return gone && object ? withParents(parts, new Map([[object.id, gone.id]])) : null;
  },
  object_in_itself: changed("object", (object) => ({
    ...object,
    place: { ...object.place, parentId: object.id },
  })),
  objects_in_each_other: (parts) => {
    const ids = itemsOf(parts).flatMap((item) => (item.tag === "object" ? [item.id] : []));
    const [first, last] = [ids[0], ids.at(-1)];

    return first !== undefined && last !== undefined && first !== last
      ? withParents(
          parts,
          new Map([
            [first, last],
            [last, first],
          ]),
        )
      : null;
  },
  one_level_too_many: inItems((items) => {
    const at = items.findLastIndex(isA("object"));
    const last = items[at];

    if (last?.tag !== "object") {
      return null;
    }

    const deep = Array.from({ length: maxLevels.canvasObject + 1 }, (_, index) => ({
      ...last,
      id: lastId(index),
      fields: [],
      place: { ...last.place, parentId: index === 0 ? "" : lastId(index - 1) },
    }));

    return items.toSpliced(at + 1, 0, ...deep);
  }),
  gone_after_the_snapshot: changed("object", (object) => ({ ...object, gonePosition: above })),
  object_too_large: changed("object", (object) => {
    const { position = 1, writer = nobody } = object.fields[0] ?? {};

    const fields = Array.from({ length: maxCount.fields }, (_, at) => ({
      name: String(at).padStart(4, "0"),
      value: valueOf({ case: "text", value: "abc" }),
      writer,
      position,
    }));

    return { ...object, fields };
  }),
  deleted_swapped: swapped("deleted"),
  deleted_twice: twice("deleted"),
  deleted_and_there: inItems((items) => {
    const object = items.find(isA("object"));
    const deleted = items.filter(isA("deleted")).map(({ id }) => id);

    if (!object) {
      return null;
    }

    return [
      ...items.filter(isA("object")),
      ...[...deleted, object.id].toSorted(byBytes).map((id): Item => ({ tag: "deleted", id })),
      ...items.filter(({ tag }) => tag !== "object" && tag !== "deleted"),
    ];
  }),
  clients_swapped: swapped("client"),
  client_twice: twice("client"),
  client_without_numbers: inItems((items) => {
    const at = items.findIndex(isA("client"));

    return at === -1 ? null : items.toSpliced(at, 0, { tag: "client", clientId: "\0", floor: 1, lastSavedAt: 1 });
  }),
  client_with_another_time: changed("client", (client) => ({
    ...client,
    lastSavedAt: client.lastSavedAt + 1,
  })),
  client_without_a_time: changed("client", (client) => ({ ...client, lastSavedAt: 0 })),
  numbers_swapped: innerSwapped("saved"),
  number_twice: innerTwice("saved"),
  number_below_the_floor: changed("client", (client, items) => {
    const saved = items[items.indexOf(client) + 1];

    return saved?.tag === "saved" ? { ...client, floor: saved.number + 1 } : null;
  }),
  number_after_the_snapshot: changed("saved", (saved) => ({ ...saved, position: above })),
  runs_swapped: swapped("run"),
  run_twice: twice("run"),
  run_by_hand: changed("run", ({ author, ...run }) => ({ ...run, author: { id: author.id } })),
  run_after_the_snapshot: inItems((items) => {
    const at = items.findLastIndex(isA("run"));
    const run = items[at];

    return run?.tag === "run" && at === items.length - 1
      ? items.with(at, {
          ...run,
          author: { id: run.author.id, agent: { run: above, personId: "ann" } },
        })
      : null;
  }),
  open_with_an_end: changed("run", (run) =>
    run.stage === RunStage.open ? { ...run, closedAt: above } : null,
  ),
  open_and_too_old: changed("run", (run) =>
    run.stage === RunStage.open ? { ...run, tooOld: true, undoSize: 0, undoItems: 0 } : null,
  ),
  closed_without_a_position: changed("run", (run) =>
    run.stage === RunStage.open ? null : { ...run, closedAt: 0 },
  ),
  closed_before_its_start: changed("run", (run) =>
    run.stage === RunStage.open ? null : { ...run, closedAt: run.author.agent?.run ?? 1 },
  ),
  closed_after_the_snapshot: changed("run", (run) =>
    run.stage === RunStage.open ? null : { ...run, closedAt: above },
  ),
  two_closed_at_once: inItems((items) => {
    const [first, second] = items.filter(
      (item) => item.tag === "run" && item.stage !== RunStage.open,
    );

    return first?.tag === "run" && second?.tag === "run"
      ? items.with(items.indexOf(first), { ...first, closedAt: second.closedAt })
      : null;
  }),
  closed_together_and_undone: togetherAs((run) => ({
    ...run,
    stage: RunStage.undone,
    undoSize: 0,
    undoItems: 0,
  })),
  closed_together_for_another: togetherAs(({ author, ...run }) => ({
    ...run,
    author: { ...author, agent: { run: author.agent?.run ?? 0, personId: "~" } },
  })),
  closed_together_before_an_end: withoutItsEnd((end, { closedAt }) => [
    { ...end, position: closedAt - 1 },
  ]),
  closed_together_without_an_end: withoutItsEnd(() => []),
  stops_swapped: swapped("stop"),
  stop_twice: twice("stop"),
  stop_comes_back: comesBack("stop"),
  stop_after_the_snapshot: changed("stop", (stop) => ({ ...stop, position: above })),
  ends_of_access_swapped: swapped("access"),
  end_of_access_twice: twice("access"),
  end_of_access_comes_back: comesBack("access"),
  end_of_access_after_the_snapshot: changed("access", (end) => ({ ...end, position: above })),
  undone_and_too_old: changed("run", (run) =>
    run.stage === RunStage.undone ? { ...run, tooOld: true } : null,
  ),
  undone_with_a_size: changed("run", (run) =>
    run.stage === RunStage.undone ? { ...run, undoSize: 1024, undoItems: 2 } : null,
  ),
  undone_with_earlier: inItems((items) =>
    withEarlier(items, (run) => run.stage === RunStage.undone),
  ),
  too_old_with_earlier: inItems((items) => {
    const at = items.findIndex(
      (item, index) =>
        item.tag === "run" && item.stage === RunStage.ended && items[index + 1]?.tag === "earlier",
    );

    const run = items[at];

    return run?.tag === "run"
      ? items.with(at, { ...run, tooOld: true, undoSize: 0, undoItems: 0 })
      : null;
  }),
  size_other: changed("run", (run) =>
    run.stage === RunStage.undone ? null : { ...run, undoSize: run.undoSize + 1 },
  ),
  items_other: changed("run", (run) =>
    run.stage === RunStage.undone ? null : { ...run, undoItems: run.undoItems + 1 },
  ),
  earlier_swapped: innerSwapped("earlier"),
  earlier_twice: innerTwice("earlier"),
  earlier_value_without_writer: (parts) =>
    withFirstEarlier(parts, ({ kind }) =>
      kind.case === "field"
        ? { kind: { case: "field", value: { name: kind.value.name, value: nothing, writer: 0 } } }
        : null,
    ),
  earlier_writer_without_value: (parts) =>
    withFirstEarlier(parts, ({ kind }) =>
      kind.case === "field" && kind.value.writer !== 0
        ? { kind: { case: "field", value: { name: kind.value.name, writer: kind.value.writer } } }
        : null,
    ),
  earlier_of_nothing: earlierAs((one) => ({ ...one, objectId: `${one.objectId}~` })),
  earlier_field_of_the_run: earlierAs((one, author) =>
    one.what.case === "field" && one.what.before
      ? { ...one, what: { ...one.what, before: { ...one.what.before, writer: author } } }
      : null,
  ),
  earlier_order_of_the_run: earlierAs((one, author) =>
    one.what.case === "order" && one.what.writer
      ? { ...one, what: { ...one.what, writer: author } }
      : null,
  ),
  earlier_point_of_the_run: earlierAs((one, author) =>
    one.what.case === "point" && one.what.writer
      ? { ...one, what: { ...one.what, writer: author } }
      : null,
  ),
  home_of_the_run: earlierAs((one, author) =>
    one.what.case === "move"
      ? { ...one, what: { ...one.what, placeWriter: author, pointWriter: author } }
      : null,
  ),
  home_before_its_start: earlierAs((one) =>
    one.what.case === "move" ? { ...one, what: { ...one.what, movedAt: one.run } } : null,
  ),
  home_after_the_snapshot: earlierAs((one) =>
    one.what.case === "move" ? { ...one, what: { ...one.what, movedAt: above } } : null,
  ),
  home_and_an_order: earlierWith((one) =>
    one.what.case === "move"
      ? { ...one, what: { case: "order", order: new Uint8Array([1]), writer: nobody } }
      : null,
  ),
  home_and_a_point: earlierWith((one) =>
    one.what.case === "move"
      ? { ...one, what: { case: "point", point: { x: 0, y: 0 }, writer: nobody } }
      : null,
  ),
  only_written_twice: earlierAs((one) =>
    one.what.case === "point" && one.what.writer
      ? { ...one, what: { case: "point", point: null, writer: null } }
      : null,
  ),
  deleted_without_ancestors: withoutEarlier("ancestors"),
  deleted_without_the_object: withoutEarlier("object"),
  deleted_another_object: earlierAs((one) =>
    one.what.case === "object"
      ? { ...one, what: { case: "object", object: { ...one.what.object, id: "~" } } }
      : null,
  ),
  deleted_after_the_snapshot: earlierAs((one) =>
    one.what.case === "ancestors" ? { ...one, what: { ...one.what, at: above } } : null,
  ),
  deleted_fields_swapped: earlierAs((one) => {
    if (one.what.case !== "object") {
      return null;
    }

    const [first, second, ...rest] = one.what.object.fields;

    return first && second
      ? {
          ...one,
          what: {
            case: "object",
            object: { ...one.what.object, fields: [second, first, ...rest] },
          },
        }
      : null;
  }),
} satisfies Readonly<Record<string, (parts: Parts) => Parts | null>>;

const itemsOf = (parts: Parts): Items => parts.flatMap((one) => readPart(one)?.items ?? []);

const withParents = (parts: Parts, parents: ReadonlyMap<string, string>): Parts =>
  parts.flatMap((bytes) => {
    const part = readPart(bytes);

    const next =
      part &&
      repack(part, (items) =>
        items.map((item) => {
          const parentId = item.tag === "object" ? parents.get(item.id) : undefined;

          return item.tag === "object" && parentId !== undefined
            ? { ...item, place: { ...item.place, parentId } }
            : item;
        }),
      );

    return (next && encoded(next)) ?? [];
  });

const withObject = (
  part: SnapshotPart,
  change: Partial<SnapshotPart["objects"][number]>,
): SnapshotPart | null => {
  const [first, ...rest] = part.objects;

  return first ? { ...part, objects: [{ ...first, ...change }, ...rest] } : null;
};

const withEarlier = (items: Items, wanted: (run: Of<"run">) => boolean): Items | null => {
  const at = items.findIndex((item) => item.tag === "run" && wanted(item));
  const run = items[at];

  return run?.tag === "run" ? items.toSpliced(at + 1, 0, nothingBefore(run)) : null;
};

type EarlierField = SnapshotPart["runs"][number]["earlier"][number];

const withFirstEarlier = (
  parts: Parts,
  change: (one: EarlierField) => Partial<EarlierField> | null,
): Parts | null =>
  firstOf(parts, (part) => {
    let isDone = false;

    const runs = part.runs.map((run) => ({
      ...run,
      earlier: run.earlier.map((one) => {
        const next = isDone ? null : change(one);
        isDone ||= next !== null;

        if (!next) {
          return one;
        }

        return { ...one, ...next };
      }),
    }));

    return isDone ? withUsedWriters({ ...part, runs }) : null;
  });

const withUsedWriters = (part: SnapshotPart): SnapshotPart => {
  const list = new Writers();

  const again = (writer: number): number => {
    const author = part.writers[writer - 1];

    return author ? list.numberOf(author) : 0;
  };

  const objects = part.objects.map((object) => ({
    ...object,
    fields: object.fields.map((field) => ({ ...field, writer: again(field.writer) })),
  }));

  const runs = part.runs.map((run) => {
    const author = again(run.author);

    return {
      ...run,
      author,
      earlier: run.earlier.map((one) => withWriters(one, again)),
    };
  });

  return { ...part, objects, runs, writers: list.list };
};

export type Misfit = keyof typeof misfits;

export const misfitNames = Object.keys(misfits).filter((name): name is Misfit => name in misfits);

/** Null when this snapshot has nothing that could be damaged in this way. */
export const misfit = (parts: Parts, name: Misfit): Parts | null => misfits[name](parts);

const otherValue = ({ kind }: Value): Value =>
  kind.case === "nothing" ? valueOf({ case: "flag", value: false }) : nothing;

const isValue = (record: object): record is Value =>
  isRecord(partsOf(record).get("kind")) && !("objectId" in record);

type Change = () => Part;

const changesOf = (part: Part): ReadonlyArray<Change> => {
  if (is(number(), part)) {
    return [() => part + 1, ...(part > 0 ? [() => part - 1] : [])];
  }

  if (is(string(), part)) {
    return [() => `${part}~`];
  }

  if (is(boolean(), part)) {
    return [() => !part];
  }

  if (isBytes(part)) {
    return [() => part.with(-1, (part.at(-1) ?? 0) ^ 1)];
  }

  if (isList(part)) {
    return part.flatMap((item, at) => [
      () => part.toSpliced(at, 1),
      ...changesOf(item).map((change) => () => part.with(at, change())),
    ]);
  }

  if (!isRecord(part)) {
    return [];
  }

  if (isValue(part)) {
    return [() => otherValue(part)];
  }

  return [...partsOf(part)].flatMap(([name, inner]) =>
    changesOf(inner).map((change) => () => ({ ...part, [name]: change() })),
  );
};

/** The parts with one thing changed, for each thing that can be changed. */
export const oneThingOther = (parts: Parts): ReadonlyArray<() => Parts | null> =>
  parts.flatMap((bytes, at) =>
    changesOf(messageOf(bytes)).map((change) => () => {
      const next = encoded(
        parse(
          custom<SnapshotPart>((value) => is(object({ format: number() }), value)),
          change(),
        ),
      );

      return next && parts.with(at, next);
    }),
  );

const joined = (parts: ReadonlyArray<ReadPart>): Items =>
  parts
    .flatMap(({ items }) => items)
    .filter((item, at, all) => !(isHead(item) && same(item, all[at + 1])));

const isHead = ({ tag }: Item): boolean => tag === "client" || tag === "run";

const aboutOf = (parts: ReadonlyArray<ReadPart>) => parts.map(({ items: _, ...rest }) => rest);

/** A part can end with a run and nothing of it, or without this run. Both are right. */
export const isOnlyAnotherCut = (good: Parts, given: Parts): boolean => {
  const [before, after] = [good, given].map((parts) => parts.flatMap((one) => readPart(one) ?? []));

  if (!before || !after || before.length !== after.length) {
    return false;
  }

  return same(aboutOf(before), aboutOf(after)) && same(joined(before), joined(after));
};
