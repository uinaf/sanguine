import { repeatedWrites } from "./generate.ts";
import { objectSize } from "./document.ts";
import { idLimit, maxSize } from "./messages.ts";
import type { Change, Field, Proposal } from "./messages.ts";
import { badTurns } from "./run.ts";
import type { Op } from "./run.ts";
import { nothing, textSize, valueOf } from "./values.ts";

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

const reloaded: Op = { tag: "restart", landed: false, chunk: 0 };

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

const proposal = (
  number: number,
  changes: ReadonlyArray<Change>,
  { oldestOpenEdit = 1, digest = new Uint8Array(32).with(31, number & 255) } = {},
): Proposal => ({
  author: { id: "ann" },
  oldestOpenEdit,
  edit: { clientId: "A", number, digest, changes },
});

const group = (proposals: ReadonlyArray<Proposal>): Op => ({ tag: "decide", proposals });

const numbers = (from: number, count: number): ReadonlyArray<number> =>
  Array.from({ length: count }, (_, at) => from + at);

const digests = (): ReadonlyArray<Op> => {
  const digest = new Uint8Array(32).fill(7);
  const others = digest.map((_, at) => at);
  const again = [...others].map((at) => proposal(1, [], { digest: digest.with(at, 8) }));
  const first = proposal(1, [create], { digest });

  return [group([first]), stored, group([...again, first])];
};

const manyNumbers: ReadonlyArray<Op> = [
  ...numbers(0, 9).map((at) =>
    group(numbers(1 + at * groupLimit, groupLimit).map((number) => proposal(number, []))),
  ),
  group([proposal(257, []), proposal(1000, [create]), proposal(9 * groupLimit + 1, [])]),
  group([proposal(9 * groupLimit + 2, [], { oldestOpenEdit: 2000 }), proposal(1999, [])]),
];

const setNothing: Change = {
  kind: { case: "setField", value: { objectId: id, field: { name: "y", value: nothing } } },
};

const times = (count: number, change: Change): ReadonlyArray<Change> =>
  Array.from({ length: count }, () => change);

const most = { changes: 10_000, fields: 4096, entries: 10_000 };

const manyChanges = (): ReadonlyArray<Op> => {
  const fit = Math.floor((entry - 1024) / (256 + 2));

  return [
    group([proposal(1, [create, ...times(999, setNothing)])]),
    stored,
    group([proposal(2, times(fit, setNothing))]),
    stored,
    reloaded,
    group([proposal(3, times(fit + 1, setNothing))]),
    group([proposal(4, times(most.changes, setNothing))]),
    group([proposal(5, [...times(most.changes - 1, setNothing), missing])]),
  ];
};

const objectWithFields = (names: ReadonlyArray<string>): Change => ({
  kind: {
    case: "create",
    value: { objectId: id, type: "t", fields: names.map((name) => ({ name, value: nothing })) },
  },
});

const manyFields = (): ReadonlyArray<Op> => {
  const names = numbers(0, 2048).map((code) => String.fromCodePoint(code));
  const more = numbers(2048, most.fields - names.length).map((at) => `n${at}`);
  let size = 256 + 2;

  const fit = names.findIndex((name) => {
    size += 256 + textSize(name);

    return size > canvasObject;
  });

  return [
    group([proposal(1, [objectWithFields(names.slice(0, fit + 1))])]),
    group([proposal(2, [objectWithFields([...names, ...more])])]),
    group([proposal(3, [objectWithFields([...names, ...more.slice(1), "a"])])]),
    group([proposal(4, [objectWithFields(names.slice(0, fit))])]),
    stored,
    group([proposal(5, [remove(id)])]),
    stored,
    reloaded,
  ];
};

const shortNames = numbers(0, 128).map((code) => String.fromCodePoint(code));

const manyItems = (over: number): ReadonlyArray<Op> => {
  const field = 256 + 1;
  const object = 256 + 2;
  const full = shortNames.length;
  const items = Math.floor((entry - 1024 - 32 * object) / field) + over;

  const objects = shortNames.slice(0, 32).map((objectId, at): Change => {
    const names = shortNames.slice(0, Math.max(0, Math.min(full, items - at * full)));
    const fields = names.map((name) => ({ name, value: nothing }));

    return { kind: { case: "create", value: { objectId, type: "t", fields } } };
  });

  return [group([proposal(1, objects)]), ...(over > 0 ? [] : [stored, reloaded])];
};

const manyEntries = (): ReadonlyArray<Op> => {
  const groups = Math.ceil(most.entries / groupLimit);

  return [
    ...numbers(0, groups).flatMap((at) => {
      const from = 1 + at * groupLimit;
      const count = Math.min(groupLimit, most.entries + 1 - from);

      const proposals = numbers(from, count).map((number) =>
        proposal(number, [number === 1 ? create : setNothing], { oldestOpenEdit: number }),
      );

      return [group(proposals), stored];
    }),
    reloaded,
  ];
};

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
    reloaded,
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
  "an entry of deletes at the limit": [...deletes(0), stored, reloaded],
  "an entry of deletes 1 above the limit": deletes(1),
  "an entry of writes at the limit": [...writes(0), stored, reloaded],
  "an entry of writes 1 above the limit": writes(1),
  "digests that differ in one byte": digests(),
  "one client with more settled numbers than a group has edits": manyNumbers,
  "as many changes as an edit can have": manyChanges(),
  "as many fields as an object can have": manyFields(),
  "as many items as an entry can have": manyItems(0),
  "1 item more than an entry can have": manyItems(1),
  "as many entries as a load can have": manyEntries(),
  "settled numbers of one client on two pages": numbersOverPages,
  "a view that no core can give in one page": [
    ...manyPages,
    ...badTurns.map((turn): Op => ({ tag: "read", copy: "confirmed", turn })),
  ],
};
