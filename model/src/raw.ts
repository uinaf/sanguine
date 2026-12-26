import { maxCount, maxItems } from "./messages.ts";

const varint = (value: number): ReadonlyArray<number> =>
  value < 128 ? [value] : [(value & 127) | 128, ...varint(value >>> 7)];

const part = (field: number, content: Uint8Array): Uint8Array =>
  Buffer.concat([Uint8Array.from([field * 8 + 2, ...varint(content.length)]), content]);

const text = (field: number, value: string): Uint8Array => part(field, Buffer.from(value));

const join = (...parts: ReadonlyArray<Uint8Array>): Uint8Array => Buffer.concat(parts);

const times = (count: number, piece: Uint8Array): Uint8Array =>
  Buffer.concat(Array.from({ length: count }, () => piece));

const fieldOf = (tag: number): Uint8Array =>
  part(tag, join(text(1, "x"), part(2, part(1, new Uint8Array()))));

const set = part(4, part(2, join(text(1, "o"), fieldOf(2), text(3, "t"))));

const key = Uint8Array.from([128]);
const topPlace = part(4, part(2, key));
const zeroPoint = part(5, new Uint8Array());

const createWith = (fields: number): Uint8Array =>
  part(
    4,
    part(1, join(text(1, "o"), text(2, "t"), times(fields, fieldOf(3)), topPlace, zeroPoint)),
  );

const proposalOf = (changes: Uint8Array, sender = text(1, "ann")): Uint8Array => {
  const name = join(text(8, "history"), part(10, new Uint8Array(16)));
  const digest = part(3, new Uint8Array(32));
  const edit = join(text(1, "A"), Uint8Array.from([16, 1]), digest, changes, name);

  return part(
    1,
    join(part(1, sender), Uint8Array.from([16, 1]), part(3, edit), part(4, new Uint8Array())),
  );
};

const time = (field: number, name: BadTime): Uint8Array =>
  Uint8Array.from(name === "time_missing" ? [] : [field * 8, ...badTimes[name]]);

const decide = (
  proposals: Uint8Array,
  savedAt: Uint8Array = Uint8Array.from([16, 1]),
  heldIds: Uint8Array = new Uint8Array(),
): Uint8Array => part(2, join(proposals, savedAt, heldIds));

const endAccess = (person: string, request: number, savedAt: ReadonlyArray<number>): Uint8Array =>
  part(12, join(text(1, person), part(3, new Uint8Array(request)), Uint8Array.from(savedAt)));

/** The codec refuses to write these. */
export const badEnds = {
  right: endAccess("ann", 16, [40, 1]),
  nobody: endAccess("", 16, [40, 1]),
  shortRequest: endAccess("ann", 15, [40, 1]),
  noTime: endAccess("ann", 16, []),
} as const;

const id = text(1, "o");
const top = part(2, new Uint8Array());

const tooFar = {
  right: [8, 128, 128, 128, 128, 128, 128, 64],
  left: [8, 255, 255, 255, 255, 255, 255, 63],
} as const;

const pointWith = (bytes: ReadonlyArray<number> = []): Uint8Array =>
  part(3, Uint8Array.from(bytes));

const badChanges = {
  from_missing_on_a_point: part(5, join(id, pointWith(), text(4, "t"))),
  from_missing_on_an_order: part(6, join(id, part(3, key), text(4, "t"))),
  from_missing_on_a_delete: part(3, join(id, text(3, "t"))),
  place_missing: part(1, join(id, text(2, "t"), zeroPoint)),
  point_missing: part(1, join(id, text(2, "t"), topPlace)),
  moved_without_a_point: part(4, join(id, part(3, part(2, key)), text(5, "t"))),
  moved_without_a_place: part(4, join(id, part(4, new Uint8Array()), text(5, "t"))),
  order_missing: part(6, join(id, top, text(4, "t"))),
  order_too_long: part(
    6,
    join(id, top, part(3, new Uint8Array(maxCount.orderKey + 1)), text(4, "t")),
  ),
  point_too_far_right: part(5, join(id, top, pointWith(tooFar.right), text(4, "t"))),
  point_too_far_left: part(5, join(id, top, pointWith(tooFar.left), text(4, "t"))),
  type_missing_on_a_field: part(2, join(id, fieldOf(2))),
  type_missing_on_a_delete: part(3, join(id, top)),
  type_missing_on_a_move: part(4, join(id, part(3, part(2, key)), part(4, new Uint8Array()))),
  type_missing_on_a_point: part(5, join(id, top, pointWith())),
  type_missing_on_an_order: part(6, join(id, top, part(3, key))),
  type_empty: part(2, join(id, fieldOf(2), text(3, ""))),
} as const;

export type BadChange = keyof typeof badChanges;

const badTimes = {
  time_missing: [],
  time_0: [0],
  time_too_large: [128, 128, 128, 128, 128, 128, 128, 16],
} as const;

type BadTime = keyof typeof badTimes;

const run = Uint8Array.from([8, 1]);

const badAuthors = {
  author_missing: new Uint8Array(),
  author_empty: text(1, ""),
  agent_empty: join(text(1, "bot"), part(2, new Uint8Array())),
  run_missing: join(text(1, "bot"), part(2, text(2, "ann"))),
  run_0: join(text(1, "bot"), part(2, join(Uint8Array.from([8, 0]), text(2, "ann")))),
  person_missing: join(text(1, "bot"), part(2, run)),
  person_empty: join(text(1, "bot"), part(2, join(run, text(2, "")))),
} as const;

type BadAuthor = keyof typeof badAuthors;

const badSenders = {
  sender_missing: new Uint8Array(),
  sender_empty: text(1, ""),
  sender_agent_empty: join(text(1, "bot"), part(2, new Uint8Array())),
  sender_person_empty: join(text(1, "bot"), part(2, text(1, ""))),
} as const;

type BadSender = keyof typeof badSenders;

const namesOf = <T extends object>(record: T): ReadonlyArray<Extract<keyof T, string>> =>
  Object.keys(record).filter((name): name is Extract<keyof T, string> =>
    Object.hasOwn(record, name),
  );

export const badChangeNames = namesOf(badChanges);

export const isBadChange = (name: string): name is BadChange => name in badChanges;

export const inputWithChange = (name: BadChange): Uint8Array =>
  decide(proposalOf(part(4, badChanges[name])));

/** What is wrong with the time or the author of an entry. */
export const badFrames = [...namesOf(badTimes), ...namesOf(badAuthors)];

export type BadFrame = BadTime | BadAuthor;

/** What is wrong with the time or the sender of an input. */
export const badInputs = [...namesOf(badTimes), ...namesOf(badSenders)];

export type BadInput = BadTime | BadSender;

const isTime = (name: BadFrame | BadInput): name is BadTime => name in badTimes;

export const isBadFrame = (name: string): name is BadFrame => badFrames.some((one) => one === name);

export const isBadInput = (name: string): name is BadInput => badInputs.some((one) => one === name);

export const inputWithFrame = (name: BadInput): Uint8Array =>
  isTime(name) ? decide(proposalOf(set), time(2, name)) : decide(proposalOf(set, badSenders[name]));

/** The time or the first writer of an entry in its bytes. */
export const entryWith = (entry: Uint8Array, name: BadFrame): Uint8Array => {
  const parts: Array<Uint8Array> = [];
  const wanted = isTime(name) ? 3 : 2;
  let isDone = false;

  for (const { field, bytes } of partsIn(entry)) {
    if (field !== wanted || isDone) {
      parts.push(bytes);
      continue;
    }

    parts.push(isTime(name) ? time(3, name) : part(2, badAuthors[name]));
    isDone = true;
  }

  return join(...parts);
};

const writerPaths = {
  point_writer_0: [5, 4],
  order_writer_0: [6, 4],
  moved_place_writer_0: [4, 5],
  moved_point_writer_0: [4, 7],
  deleted_place_writer_0: [3, 1, 5],
  deleted_point_writer_0: [3, 1, 7],
} as const;

export type Writer0 = keyof typeof writerPaths;

export const writers0 = namesOf(writerPaths);

export const isWriter0 = (name: string): name is Writer0 => name in writerPaths;

/** Says 0 for a writer in the last change that has it. The codec refuses to write that. */
export const withWriter0 = (entry: Uint8Array, name: Writer0): Uint8Array => {
  const bytes = Uint8Array.from(entry);
  const at = findNumber(bytes, [4, 4, ...writerPaths[name]]);

  return at === null ? bytes : bytes.with(at, 0);
};

const findNumber = (
  message: Uint8Array,
  [field, ...inner]: ReadonlyArray<number>,
  from = 0,
): number | null => {
  for (const { field: number, bytes, start } of partsIn(message).toReversed()) {
    if (number !== field) {
      continue;
    }

    if (inner.length === 0) {
      return bytes.length === 2 ? from + bytes.byteOffset - message.byteOffset + 1 : null;
    }

    const at = findNumber(
      bytes.subarray(start),
      inner,
      from + bytes.byteOffset - message.byteOffset + start,
    );

    if (at !== null) {
      return at;
    }
  }

  return null;
};

const partsIn = (message: Uint8Array) => {
  const parts: Array<{
    readonly field: number;
    readonly bytes: Uint8Array;
    readonly start: number;
  }> = [];

  let at = 0;

  const number = (): number => {
    let value = 0;

    for (let scale = 1; ; scale *= 128) {
      const byte = message[at] ?? 0;
      at += 1;
      value += (byte % 128) * scale;

      if (byte < 128) {
        return value;
      }
    }
  };

  while (at < message.length) {
    const start = at;
    const key = number();
    const length = number();
    const content = at - start;
    at += key % 8 === 2 ? length : 0;
    parts.push({ field: key >>> 3, bytes: message.subarray(start, at), start: content });
  }

  return parts;
};

const itemsOf = (items: number): Uint8Array => {
  const full = maxCount.fields + 1;
  const creates = Math.floor(items / full);

  return join(times(creates, createWith(maxCount.fields)), times(items - creates * full, set));
};

const above = {
  too_many_changes: () => decide(proposalOf(times(maxCount.changes + 1, set))),
  too_many_fields: () => decide(proposalOf(createWith(maxCount.fields + 1))),
  too_many_items: () => decide(proposalOf(itemsOf(maxItems.edit + 1))),
  too_many_held_ids: () =>
    decide(proposalOf(set), undefined, times(maxCount.heldIds + 1, text(3, "o"))),
  too_many_items_together: () => {
    const whole = maxItems.edit + 1;
    const edits = Math.floor(maxItems.coreInput / whole);
    const rest = maxItems.coreInput + 1 - edits * whole - 1;

    return decide(
      join(times(edits, proposalOf(itemsOf(maxItems.edit))), proposalOf(itemsOf(rest))),
    );
  },
} as const;

export type AboveCount = keyof typeof above;

export const aboveCounts = Object.keys(above).filter((name): name is AboveCount =>
  Object.hasOwn(above, name),
);

export const inputAbove = (name: AboveCount): Uint8Array => above[name]();
