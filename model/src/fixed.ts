import { largestName } from "@sanguine.build/core/inside";
import { changesCases, guess, longId } from "./fixed-changes.ts";
import { frameCases } from "./fixed-frame.ts";
import { groupCases } from "./fixed-group.ts";
import { fullCases } from "./fixed-full.ts";
import { floorCases } from "./fixed-floor.ts";
import { heldTreeCases } from "./fixed-held-tree.ts";
import { holdCases } from "./fixed-holds.ts";
import { refusalCases } from "./fixed-refusals.ts";
import { partCases } from "./fixed-parts.ts";
import { runCases } from "./fixed-runs.ts";
import { undoCases } from "./fixed-undo.ts";
import { seenCases } from "./fixed-seen.ts";
import { treeCases } from "./fixed-tree.ts";
import { eachInputDuring, placeCases } from "./fixed-places.ts";
import { repeatedWrites } from "./generate.ts";
import { objectSize } from "./document.ts";
import { idLimit, maxCount, maxItems, maxSize } from "./messages.ts";
import type { Change, Field, Proposal } from "./messages.ts";
import { aboveCounts } from "./raw.ts";
import { badTurns, changesTurns } from "./run.ts";
import type { BadTurn, InputOp, Op, Target } from "./run.ts";
import type { CopyName } from "./core.ts";
import { seeing } from "./seen.ts";
import { nothing, valueOf } from "./values.ts";
import { atTop, drag, make, remove } from "./placing.ts";

const id = "o";
const field: Field = { name: "x", value: valueOf({ case: "text", value: "v".repeat(2000) }) };

const proposed = (number: number, changes: ReadonlyArray<Change>): Proposal => ({
  sender: { id: "ann" },
  oldestOpenEdit: 1,
  edit: {
    clientId: "A",
    number,
    digest: new Uint8Array(32).with(31, number),
    changes,
    run: 0,
    countsIn: "",
    ...largestName,
  },
});

export const decide = (number: number, changes: ReadonlyArray<Change>): InputOp => ({
  tag: "decide",
  proposals: [proposed(number, changes)],
});

const create: Change = {
  kind: { case: "create", value: { objectId: id, type: "t", ...atTop, fields: [field] } },
  seenUpTo: 0,
};

const missing: Change = {
  kind: { case: "setField", value: { objectId: "missing", field: { name: "x", value: nothing } } },
  seenUpTo: 0,
};

export const stored: InputOp = { tag: "stored", headOff: 0 };

const reloaded: Op = { tag: "restart", landed: false, chunk: 0 };

const wholeObject = (
  objectId: string,
  size: number,
  names: ReadonlyArray<string> = ["a", "b", "c", "名"],
): Change => {
  const empty = names.map((name) => ({ name, value: nothing }));
  const left = size - objectSize({ id: objectId, type: "t", fields: empty });
  const share = Math.floor(left / names.length);

  const fields = names.map((name, at) => {
    const length = at === 0 ? left - share * (names.length - 1) : share;

    return { name, value: valueOf({ case: "text", value: "x".repeat(length) }) };
  });

  return {
    kind: { case: "create", value: { objectId, type: "t", ...atTop, fields } },
    seenUpTo: 0,
  };
};

const { canvasObject, entry } = maxSize;

const fullEntry = (name: string, over: number): ReadonlyArray<Change> => [
  ...[1, 2, 3].map((at) => wholeObject(`${name}${at}`, canvasObject)),
  wholeObject(`${name}4`, entry + over - 1024 - 3 * canvasObject),
];

const largeObject = (objectId: string): Change => {
  const value = valueOf({ case: "data", value: new Uint8Array(65_000).fill(1) });
  const fields = ["a", "b", "c", "d"].map((name) => ({ name, value }));

  return {
    kind: { case: "create", value: { objectId, type: "t", ...atTop, fields } },
    seenUpTo: 0,
  };
};

const longText = (first: string): string => first.padEnd(idLimit, "-");

export const set = (objectId: string, name: string, size: number): Change => {
  const value = valueOf({ case: "text", value: "x".repeat(size) });

  return { kind: { case: "setField", value: { objectId, field: { name, value } } }, seenUpTo: 0 };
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

  return { kind: { case: "create", value: { objectId, type, ...atTop, fields } }, seenUpTo: 0 };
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
    decide(1, [longObject("1", 1920 + 4 * size), longObject("2", 1920)]),
    stored,
    decide(2, [...twice, set(longText("2"), longText("e"), left + over)]),
  ];
};

const groupLimit = 256;

const refusedGroup = (client: number): Op => ({
  tag: "decide",
  proposals: Array.from({ length: groupLimit }, (_, at) => ({
    sender: { id: "ann" },
    oldestOpenEdit: 1,
    edit: {
      clientId: `many${client}`,
      number: at + 1,
      digest: new Uint8Array(32).fill(client),
      changes: [],
      run: 0,
      countsIn: "",
      ...largestName,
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

const saved = 15;

const aboveFloor = (number: number, changes: ReadonlyArray<Change>): Proposal =>
  proposal(number, changes, {
    oldestOpenEdit: 2,
    digest: new Uint8Array(32).with(30, number >> 8).with(31, number & 255),
  });

const numbersAboveFloor = (): ReadonlyArray<Op> => {
  const objects = numbers(2, saved).map((number) =>
    aboveFloor(number, [wholeObject(`full${number}`, canvasObject)]),
  );

  const refused = numbers(2 + saved, 832).map((number) => aboveFloor(number, []));

  return [
    ...[0, 4, 8, 12].flatMap((from) => [group(objects.slice(from, from + 4)), stored]),
    ...[0, 1, 2, 3].map((at) => group(refused.slice(at * groupLimit, (at + 1) * groupLimit))),
  ];
};

const proposal = (
  number: number,
  changes: ReadonlyArray<Change>,
  { oldestOpenEdit = 1, digest = new Uint8Array(32).with(31, number & 255) } = {},
): Proposal => ({
  sender: { id: "ann" },
  oldestOpenEdit,
  edit: { clientId: "A", number, digest, changes, run: 0, countsIn: "", ...largestName },
});

const group = (proposals: ReadonlyArray<Proposal>): Op => ({ tag: "decide", proposals });

const numbers = (from: number, count: number): ReadonlyArray<number> =>
  Array.from({ length: count }, (_, at) => from + at);

const largeHeads = (): ReadonlyArray<Op> => {
  const makeGroup = (from: number): Op =>
    group(
      numbers(from, groupLimit).map((number) =>
        proposal(number, [number === 1 ? create : setNothing]),
      ),
    );

  return [
    makeGroup(1),
    stored,
    makeGroup(1 + groupLimit),
    { tag: "dropped", headOff: 0, answer: "forget" },
    makeGroup(1 + groupLimit),
    stored,
    { tag: "preview", proposals: [proposal(400, [setNothing])] },
  ];
};

const setNothing: Change = {
  kind: { case: "setField", value: { objectId: id, field: { name: "y", value: nothing } } },
  seenUpTo: 0,
};

const digests = (): ReadonlyArray<Op> => {
  const digest = new Uint8Array(32).fill(7);
  const others = digest.map((_, at) => at);
  const again = [...others].map((at) => proposal(1, [], { digest: digest.with(at, 8) }));
  const first = proposal(1, [create], { digest });

  return [group([first]), stored, group([...again, first])];
};

const refusedOf = (clientId: string): Proposal => ({
  sender: { id: "ann" },
  oldestOpenEdit: 1,
  edit: {
    clientId,
    number: 1,
    digest: new Uint8Array(32).fill(1),
    changes: [],
    run: 0,
    countsIn: "",
    ...largestName,
  },
});

const manyNumbers: ReadonlyArray<Op> = [
  group([refusedOf("B")]),
  ...numbers(0, 9).map((at) =>
    group(numbers(1 + at * groupLimit, groupLimit).map((number) => proposal(number, []))),
  ),
  group([proposal(257, []), proposal(1000, [create]), proposal(9 * groupLimit + 1, [])]),
  group([proposal(9 * groupLimit + 2, [], { oldestOpenEdit: 2000 }), proposal(1999, [])]),
];

const times = (count: number, change: Change): ReadonlyArray<Change> =>
  Array.from({ length: count }, () => change);

const { changes: mostChanges, entries: mostEntries, fields: mostFields } = maxCount;

const dragged = drag(id, "", 1);
const draggedLonger = drag("oo", "", 1);

const manyChanges = (): ReadonlyArray<Op> => [
  group([proposal(1, [create, make("oo"), ...times(998, setNothing)])]),
  stored,
  group([proposal(2, times(mostChanges, dragged))]),
  stored,
  reloaded,
  group([proposal(3, times(mostChanges, draggedLonger))]),
  group([proposal(4, [...times(mostChanges - 1, draggedLonger), missing])]),
];

const manyTogether = (): ReadonlyArray<Op> => {
  const edits = Math.floor(maxItems.coreInput / (mostChanges + 1));
  const rest = maxItems.coreInput - edits * (mostChanges + 1) - 1;

  const all = [
    ...numbers(2, edits).map((number) => proposal(number, times(mostChanges, dragged))),
    proposal(edits + 2, times(rest, dragged)),
  ];

  return [
    group([proposal(1, [create])]),
    stored,
    { tag: "preview", proposals: all },
    group(all),
    stored,
    reloaded,
  ];
};

const objectWithFields = (names: ReadonlyArray<string>): Change => ({
  kind: {
    case: "create",
    value: {
      objectId: id,
      type: "t",
      ...atTop,
      fields: names.map((name) => ({ name, value: nothing })),
    },
  },
  seenUpTo: 0,
});

const manyFields = (): ReadonlyArray<Op> => {
  const names = numbers(0, mostFields).map((code) => String.fromCodePoint(code));
  const longer = numbers(0, mostFields).map((at) => `n${at}`);

  return [
    group([proposal(1, [objectWithFields(longer)])]),
    group([proposal(2, [objectWithFields([...longer.slice(1), "n1"])])]),
    group([proposal(3, [objectWithFields(names)])]),
    stored,
    group([proposal(4, [remove(id)])]),
    stored,
    reloaded,
  ];
};

const manyObjects = (): ReadonlyArray<Op> => {
  const ids = numbers(1, 1200).map((at) => `o${at}`);

  const creates = ids.map((objectId): Change => ({
    kind: { case: "create", value: { objectId, type: "t", ...atTop, fields: [] } },
    seenUpTo: 0,
  }));

  return [
    group([proposal(1, creates)]),
    stored,
    reloaded,
    { tag: "preview", proposals: ids.map((each, at) => proposal(at + 2, [remove(each)])) },
  ];
};

const shortNames = numbers(0, 128).map((code) => String.fromCodePoint(code));

const manyItems = ((): ReadonlyArray<Op> => {
  const count = 32;

  const objects = shortNames.slice(0, count).map((objectId, at): Change => {
    const left = maxItems.edit - count - at * shortNames.length;
    const names = shortNames.slice(0, Math.max(0, Math.min(shortNames.length, left)));
    const fields = names.map((name) => ({ name, value: nothing }));

    return make(objectId, "", { fields });
  });

  return [group([proposal(1, objects)])];
})();

const manyEntries = (): ReadonlyArray<Op> => {
  const groups = Math.ceil(mostEntries / groupLimit);

  return [
    ...numbers(0, groups).flatMap((at) => {
      const from = 1 + at * groupLimit;
      const count = Math.min(groupLimit, mostEntries + 1 - from);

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

const removeAll: Op = {
  tag: "preview",
  proposals: [1, 2, 3, 4, 5].map((number) =>
    proposal(
      number + 5,
      [1, 2, 3, 4].map((at) => remove(`${number}${at}`)),
    ),
  ),
};

const interrupt = (copy: CopyName, by: InputOp): Op => ({ tag: "interrupt", copy, by });

const previewOf = (...proposals: ReadonlyArray<Proposal>): InputOp => ({
  tag: "preview",
  proposals,
});

const largeIds = [1, 2, 3, 4, 5].map((at) => [1, 2, 3, 4].map((part) => `${at}${part}`));

const longGuess: InputOp = previewOf(
  ...largeIds.map((ids, at) =>
    proposal(
      20 + at,
      ids.map((one) => largeObject(`p${one}`)),
    ),
  ),
);

const readingsInterrupted: ReadonlyArray<Op> = [
  ...eachInputDuring("confirmed", 6),
  ...eachInputDuring("shown", 10),
  ...eachInputDuring("decided", 14),
  longGuess,
  { tag: "read", copy: "shown", turn: "after_a_wrong_page" },
  { tag: "read", copy: "shown", turn: "page_again" },
  interrupt(
    "shown",
    previewOf(
      ...largeIds.map((ids, at) =>
        proposal(
          20 + at,
          ids.map((one) => remove(one)),
        ),
      ),
    ),
  ),
];

const ask: Op = { tag: "changes", after: "own", isLost: false };

const turnOf = (copy: Target, turn: BadTurn): Op => ({ tag: "read", copy, turn, isLong: true });

const readsMore: ReadonlyArray<BadTurn> = ["past_the_end", "page_again", "last_page_again"];

const moreThan8MiB: InputOp = previewOf(
  ...["p", "q"].flatMap((name, half) =>
    largeIds.map((ids, at) =>
      proposal(
        20 + half * largeIds.length + at,
        ids.map((one) => largeObject(`${name}${one}`)),
      ),
    ),
  ),
);

const longAnswers: ReadonlyArray<Op> = [
  ask,
  longGuess,
  ...changesTurns
    .filter((turn) => !readsMore.includes(turn))
    .map((turn) => turnOf("changes", turn)),
  turnOf("shown", "changes_started"),
  turnOf("shown", "changes_skipped"),
  ask,
  turnOf("changes", "other_number_started"),
  ask,
  ...readsMore.flatMap((turn) => [moreThan8MiB, turnOf("changes", turn), ask]),
  previewOf(...guess(0, 40_000)),
  previewOf(...guess(40_000, 80_000)),
  longGuess,
  turnOf("changes", "skipped"),
  ask,
];

const newField = "a name that counts";
const newWideField = "名 counts in bytes";

const fillObject = (): ReadonlyArray<Op> => {
  const text = 100;
  const sizeWith = (fields: ReadonlyArray<Field>): number => objectSize({ id, type: "t", fields });
  const sizeOf = (name: string): number => sizeWith([{ name, value: nothing }]) - sizeWith([]);
  const size = sizeOf(newField) + text;
  const wideText = size - sizeOf(newWideField);

  return [
    decide(1, [wholeObject(id, canvasObject - size, ["a", "b", "c", "d"])]),
    stored,
    decide(2, [set(id, newField, text + 1)]),
    decide(3, [set(id, newWideField, wideText + 1)]),
    decide(4, [set(id, newWideField, wideText)]),
    stored,
    reloaded,
  ];
};

const groupsOf = (proposals: ReadonlyArray<Proposal>): ReadonlyArray<Op> =>
  Array.from({ length: Math.ceil(proposals.length / groupLimit) }, (_, at) =>
    group(proposals.slice(at * groupLimit, (at + 1) * groupLimit)),
  );

const nearlyFullPage: ReadonlyArray<Op> = [
  ...numbers(1, 5).flatMap((number) => [
    decide(
      number,
      [1, 2, 3].map((at) => wholeObject(`${number}${at}`, canvasObject)),
    ),
    stored,
  ]),
  decide(6, [wholeObject("filler", 40_000)]),
  stored,
];

const deletedOverPages: ReadonlyArray<Op> = [
  decide(
    7,
    numbers(1000, 400).flatMap((at): ReadonlyArray<Change> => {
      const objectId = longText(`${at}`);

      return [
        {
          kind: { case: "create", value: { objectId, type: "t", ...atTop, fields: [] } },
          seenUpTo: 0,
        },
        remove(objectId),
      ];
    }),
  ),
  stored,
  ...nearlyFullPage,
];

const cases: Readonly<Record<string, ReadonlyArray<Op>>> = {
  ...placeCases,
  ...changesCases,
  ...frameCases,
  ...groupCases,
  ...runCases,
  ...undoCases,
  ...floorCases,
  ...refusalCases,
  ...partCases,
  ...seenCases,
  ...holdCases,
  ...heldTreeCases,
  ...treeCases,
  ...fullCases,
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
  "an entry of no bytes": [{ tag: "strange", what: "entry_of_no_bytes" }],
  "an entry of deletes at the limit": [...deletes(0), stored, reloaded],
  "an entry of deletes 1 above the limit": deletes(1),
  "an entry of writes at the limit": [...writes(0), stored, reloaded],
  "an entry of writes 1 above the limit": writes(1),
  "digests that differ in one byte": digests(),
  "groups that end above position 255": largeHeads(),
  "one client with more settled numbers than a group has edits": manyNumbers,
  "as many changes as an edit can have": manyChanges(),
  "as many fields as an object can have": manyFields(),
  "more than 1,000 objects, and a preview of more than 1,000 edits": manyObjects(),
  "as many items as an edit can have, too large": manyItems,
  "as many items as an input can have": manyTogether(),
  "1 above each limit on counts": aboveCounts.map((what): Op => ({ tag: "strange", what })),
  "as many entries as a load can have": manyEntries(),
  "settled numbers of one client on two pages": numbersOverPages,
  "settled numbers of a client above floor 1 on two pages": numbersAboveFloor(),
  "a view that no core can give in one page": [
    ...manyPages,
    ...badTurns.map((turn): Op => ({ tag: "read", copy: "confirmed", turn })),
    ...readingsInterrupted,
  ],
  "changes: each page of a long answer out of turn": longAnswers,
  "changes: each input between two pages of a long answer": [
    ask,
    previewOf(...guess(0, 32_000, longId)),
    previewOf(...guess(32_000, 64_000, longId)),
    ...eachInputDuring("changes", 1),
    ask,
  ],
  "deleted ids on two pages": deletedOverPages,
  "more than 1,000 clients": groupsOf(numbers(1, 1280).map((at) => refusedOf(longText(`c${at}`)))),
  "a new field that fills an object, and one that is 1 above": fillObject(),
  "a number below one already settled, for an object that is missing": [
    decide(2, [create]),
    stored,
    decide(1, [missing]),
  ],
  "an entry from elsewhere with a number that was refused here": [
    decide(1, [missing]),
    { tag: "load", proposals: [proposed(1, [create])], damage: "none", afterOff: 0 },
  ],
  "an object that was created and deleted in a group that got lost": [
    decide(1, [make("lost"), remove("lost")]),
    reloaded,
    decide(2, [set("lost", "x", 1)]),
  ],
  "a short copy read before a long one has ended": [
    ...manyPages,
    removeAll,
    { tag: "read", copy: "confirmed", turn: "other_started" },
  ],
};

/** Each is made when somebody first asks for it, because three of them take seconds. */
export const fixedCases: Readonly<Record<string, ReadonlyArray<Op>>> = Object.defineProperties(
  {},
  Object.fromEntries(
    Object.entries(cases).map(([name, ops]) => {
      let seen: ReadonlyArray<Op> | null = null;
      const get = (): ReadonlyArray<Op> => (seen ??= seeing(ops));

      return [name, { enumerable: true, get }];
    }),
  ),
);
