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

const set = part(4, part(2, join(text(1, "o"), fieldOf(2))));

const createWith = (fields: number): Uint8Array =>
  part(4, part(1, join(text(1, "o"), text(2, "t"), times(fields, fieldOf(3)))));

const proposalOf = (changes: Uint8Array, sender = text(1, "ann")): Uint8Array => {
  const name = join(text(8, "history"), part(10, new Uint8Array(16)));
  const digest = part(3, new Uint8Array(32));
  const edit = join(text(1, "A"), Uint8Array.from([16, 1]), digest, changes, name);

  return part(1, join(part(1, sender), Uint8Array.from([16, 1]), part(3, edit)));
};

const time = (field: number, name: BadTime): Uint8Array =>
  Uint8Array.from(name === "time_missing" ? [] : [field * 8, ...badTimes[name]]);

const decide = (
  proposals: Uint8Array,
  savedAt: Uint8Array = Uint8Array.from([16, 1]),
  heldIds: Uint8Array = new Uint8Array(),
): Uint8Array => part(2, join(proposals, savedAt, heldIds));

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

const partsIn = (message: Uint8Array) => {
  const parts: Array<{ readonly field: number; readonly bytes: Uint8Array }> = [];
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
    at += key % 8 === 2 ? length : 0;
    parts.push({ field: key >>> 3, bytes: message.subarray(start, at) });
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
