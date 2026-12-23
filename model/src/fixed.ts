import { repeatedWrites } from "./generate.ts";
import { objectSize } from "./document.ts";
import { idLimit, maxSize } from "./messages.ts";
import type { Change, Field } from "./messages.ts";
import { badTurns } from "./run.ts";
import type { Op } from "./run.ts";
import { nothing, valueOf } from "./values.ts";

const id = "o";
const field: Field = { name: "x", value: valueOf({ case: "text", value: "v".repeat(2000) }) };

const decide = (number: number, changes: ReadonlyArray<Change>): Op => ({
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

const fullEntry = (name: string, over: number): ReadonlyArray<Change> => [
  ...[1, 2, 3].map((at) => wholeObject(`${name}${at}`, canvasObject)),
  wholeObject(`${name}4`, entry + over - 1024 - 3 * canvasObject),
];

const largeObject = (objectId: string): Change => {
  const value = valueOf({ case: "data", value: new Uint8Array(65_000).fill(1) });
  const fields = ["a", "b", "c", "d"].map((name) => ({ name, value }));

  return { kind: { case: "create", value: { objectId, type: "t", fields } } };
};

const longText = (first: string): string => first.padEnd(idLimit, "-");

const set = (objectId: string, name: string, size: number): Change => {
  const value = valueOf({ case: "text", value: "x".repeat(size) });

  return { kind: { case: "setField", value: { objectId, field: { name, value } } } };
};

const longNames = ["a", "b", "c", "d"].map(longText);

const longObject = (first: string, size: number): Change => {
  const objectId = longText(first);
  const type = longText("t");
  const empty = longNames.map((name) => ({ name, value: nothing }));
  const left = size - objectSize({ id: objectId, type, fields: empty });
  const share = Math.floor(left / 4);

  const fields = longNames.map((name, at) => {
    const length = at === 0 ? left - 3 * share : share;

    return { name, value: valueOf({ case: "text", value: "x".repeat(length) }) };
  });

  return { kind: { case: "create", value: { objectId, type, fields } } };
};

const deletes = (over: number): ReadonlyArray<Op> => {
  const names = ["1", "2", "3"];
  const last = entry + over - 1024 - 3 * canvasObject;

  return [
    ...names.flatMap((name, at) => [decide(at + 1, [longObject(name, canvasObject)]), stored]),
    decide(4, [longObject("4", last)]),
    stored,
    decide(
      5,
      [...names, "4"].map((name) => remove(longText(name))),
    ),
  ];
};

const writes = (over: number): ReadonlyArray<Op> => {
  const size = 65_000;
  const change = 256 + 2 * idLimit;
  const twice = [...longNames, ...longNames].map((name) => set(longText("1"), name, size));
  const left = entry - 1024 - twice.length * (change + 2 * size) - change;

  return [
    decide(1, [longObject("1", 1664 + 4 * size), longObject("2", 1664)]),
    stored,
    decide(2, [...twice, set(longText("2"), longText("e"), left + over)]),
  ];
};

const groupLimit = 256;

const refusedGroup = (client: number): Op => ({
  tag: "decide",
  proposals: Array.from({ length: groupLimit }, (_, at) => ({
    author: { id: "ann" },
    oldestOpenEdit: 1,
    edit: {
      clientId: `many${client}`,
      number: at + 1,
      digest: new Uint8Array(32).fill(client),
      changes: [],
    },
  })),
});

const numbersOverPages: ReadonlyArray<Op> = [
  ...Array.from({ length: 26 }, (_, client) => refusedGroup(client)),
  ...[1, 2, 3, 4].flatMap((group) => {
    const count = group === 4 ? 3 : 4;
    const ids = Array.from({ length: count }, (_, at) => `${group}${at}`);

    return [decide(group, ids.map(largeObject)), stored];
  }),
];

const manyPages: ReadonlyArray<Op> = [1, 2, 3, 4, 5].flatMap((number) => [
  decide(
    number,
    [1, 2, 3, 4].map((at) => largeObject(`${number}${at}`)),
  ),
  stored,
]);

/** Sequences that the generator could miss. They are large, so they run last. */
export const fixedCases: Readonly<Record<string, ReadonlyArray<Op>>> = {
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
  "an entry of deletes at the limit": deletes(0),
  "an entry of deletes 1 above the limit": deletes(1),
  "an entry of writes at the limit": writes(0),
  "an entry of writes 1 above the limit": writes(1),
  "settled numbers of one client on two pages": numbersOverPages,
  "a view that no core can give in one page": [
    ...manyPages,
    ...badTurns.map((turn): Op => ({ tag: "read", copy: "confirmed", turn })),
  ],
};
