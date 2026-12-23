import { repeatedWrites } from "./generate.ts";
import { objectSize } from "./document.ts";
import { maxSize } from "./messages.ts";
import type { Change, Field } from "./messages.ts";
import { badTurns } from "./run.ts";
import type { Op } from "./run.ts";
import { nothing, valueOf } from "./values.ts";

const id = "o";
const field: Field = { name: "x", value: valueOf({ case: "text", value: "v".repeat(2000) }) };

const decide = (number: number, changes: readonly Change[]): Op => ({
  tag: "decide",
  proposals: [
    {
      author: { id: "ann" },
      oldestOpenEdit: 1,
      edit: { clientId: "A", number, digest: new Uint8Array(32).with(31, number), changes },
    },
  ],
});

const create: Change = {
  kind: { case: "create", value: { objectId: id, type: "t", fields: [field] } },
};
const missing: Change = {
  kind: { case: "setField", value: { objectId: "missing", field: { name: "x", value: nothing } } },
};
const stored: Op = { tag: "stored", headOff: 0 };

const wholeObject = (objectId: string, size: number): Change => {
  const names = ["a", "b", "c", "d"];
  const empty = names.map((name) => ({ name, value: nothing }));
  const left = size - objectSize({ id: objectId, type: "t", fields: empty });
  const share = Math.floor(left / names.length);
  const fields = names.map((name, at) => {
    const length = at === 0 ? left - share * (names.length - 1) : share;
    return { name, value: valueOf({ case: "text", value: "x".repeat(length) }) };
  });
  return { kind: { case: "create", value: { objectId, type: "t", fields } } };
};

const remove = (objectId: string): Change => ({ kind: { case: "delete", value: { objectId } } });

const { canvasObject, entry } = maxSize;
const fullEntry = (name: string, over: number): readonly Change[] => [
  ...[1, 2, 3].map((at) => wholeObject(`${name}${at}`, canvasObject)),
  wholeObject(`${name}4`, entry + over - 1024 - 3 * canvasObject),
];

/** Four of them fit in one entry, and 20 are larger than any page can be. */
const largeObject = (objectId: string): Change => {
  const value = valueOf({ case: "data", value: new Uint8Array(65_000).fill(1) });
  const fields = ["a", "b", "c", "d"].map((name) => ({ name, value }));
  return { kind: { case: "create", value: { objectId, type: "t", fields } } };
};
const manyPages: readonly Op[] = [1, 2, 3, 4, 5].flatMap((number) => [
  decide(number, [1, 2, 3, 4].map((at) => largeObject(`${number}${at}`))),
  stored,
]);

/** Sequences that the generator could miss. They run before the generated ones. */
export const fixedCases: Readonly<Record<string, readonly Op[]>> = {
  "objects and entries at their limits and 1 above": [
    decide(1, [wholeObject("full", canvasObject)]),
    stored,
    decide(2, [wholeObject("large", canvasObject + 1)]),
    decide(3, [remove("full")]),
    stored,
    decide(4, fullEntry("e", 0)),
    stored,
    decide(5, fullEntry("f", 1)),
  ],
  "repeated writes, one below and one above the entry limit": [
    decide(1, [create]),
    stored,
    decide(2, repeatedWrites(id, field, -1)),
    stored,
    decide(3, repeatedWrites(id, field, 0)),
    stored,
    decide(4, repeatedWrites(id, field, 1)),
    decide(5, [...repeatedWrites(id, field, 1), missing]),
  ],
  "an entry of more bytes than the schema allows": [
    { tag: "strange", what: "entry_of_too_many_bytes" },
  ],
  "a view that no core can give in one page": [
    ...manyPages,
    ...badTurns.map((turn): Op => ({ tag: "read", copy: "confirmed", turn })),
  ],
};
