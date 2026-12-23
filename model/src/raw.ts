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

const proposalOf = (changes: Uint8Array): Uint8Array => {
  const edit = join(text(1, "A"), Uint8Array.from([16, 1]), part(3, new Uint8Array(32)), changes);

  return part(1, join(part(1, text(1, "ann")), Uint8Array.from([16, 1]), part(3, edit)));
};

const decide = (proposals: Uint8Array): Uint8Array => part(2, proposals);

const itemsOf = (items: number): Uint8Array => {
  const full = maxCount.fields + 1;
  const creates = Math.floor(items / full);

  return join(times(creates, createWith(maxCount.fields)), times(items - creates * full, set));
};

const above = {
  too_many_changes: () => decide(proposalOf(times(maxCount.changes + 1, set))),
  too_many_fields: () => decide(proposalOf(createWith(maxCount.fields + 1))),
  too_many_items: () => decide(proposalOf(itemsOf(maxItems.edit + 1))),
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
