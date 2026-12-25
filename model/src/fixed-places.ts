import { damages, frameDamages, lateDamages, strangeField } from "./damage.ts";
import type { Damage } from "./damage.ts";
import { lastNumber, valueLimit } from "./messages.ts";
import type { Change, Field, Proposal } from "./messages.ts";
import { isBadChange, isBadFrame } from "./raw.ts";
import { badTurns, strangeInputs } from "./run.ts";
import type { InputOp, Op, StrangeInput, Target } from "./run.ts";
import { nothing, valueOf } from "./values.ts";
import { atTop, drag, fromTop, move, placeIn, remove, reorder } from "./placing.ts";

const text = " Ae\u0301z ";
const other = ` ${text}`;

const proposal = (
  number: number,
  changes: ReadonlyArray<Change>,
  name = "A",
  edit: Partial<Proposal["edit"]> = {},
): Proposal => ({
  author: { id: name },
  oldestOpenEdit: 1,
  edit: { clientId: name, number, digest: new Uint8Array(32).with(31, number), changes, ...edit },
});

const create = (objectId: string, type: string, fields: ReadonlyArray<Field>): Change => ({
  kind: { case: "create", value: { objectId, type, ...atTop, fields } },
});

const set = (objectId: string, field: Field): Change => ({
  kind: { case: "setField", value: { objectId, field } },
});

const textField = (name: string, value: string): Field => ({
  name,
  value: valueOf({ case: "text", value }),
});

const one: Field = { name: "x", value: valueOf({ case: "whole", value: 1 }) };

const stored: InputOp = { tag: "stored", headOff: 0 };

const decide = (proposals: ReadonlyArray<Proposal>): InputOp => ({ tag: "decide", proposals });

const preview = (proposals: ReadonlyArray<Proposal>): InputOp => ({ tag: "preview", proposals });

const kept: ReadonlyArray<Op> = [stored, { tag: "restart", landed: false, chunk: 0 }];

const byText = (number: number, changes: ReadonlyArray<Change>): Proposal => ({
  ...proposal(number, changes, text),
  author: { id: text, agent: { run: 1, personId: text } },
});

const ask: Op = { tag: "changes", after: "own", isLost: false };

const texts: ReadonlyArray<Op> = [
  ask,
  preview([byText(1, [create(text, text, [textField(text, text)])])]),
  ask,
  decide([byText(1, [create(text, text, [textField(text, text)])])]),
  ...kept,
  preview([
    byText(1, [create("new", "t", [])]),
    byText(2, [set(text, textField(text, other)), set(text, textField(other, text))]),
  ]),
  ask,
  decide([byText(2, [set(text, textField(text, other))])]),
  ...kept,
  decide([byText(3, [set(text, textField(text, text))])]),
  ...kept,
  preview([byText(4, [remove(text)])]),
  decide([byText(4, [remove(text)])]),
  ...kept,
];

const unknown = strangeField;

const strangeProposals = (): ReadonlyArray<Proposal> => {
  const fields = (name: string): ReadonlyArray<Field> => [
    { name, value: nothing, unknown },
    { name, value: { ...nothing, unknown } },
    { name, value: valueOf({ case: "nothing", value: { unknown } }) },
  ];

  const place = placeIn("", "90");
  const point = { x: 3, y: 4 };
  const { order } = place;
  const from = fromTop;
  const oddFrom = { ...from, unknown };
  const oddPlace = { ...place, unknown };
  const oddPoint = { ...point, unknown };

  const changes: ReadonlyArray<Change> = [
    { ...create("n0", "t", []), unknown },
    {
      kind: { case: "create", value: { objectId: "n1", type: "t", ...atTop, fields: [], unknown } },
    },
    ...fields("x").map((field, at) => create(`n${at + 2}`, "t", [field])),
    { ...set("o", one), unknown },
    { kind: { case: "setField", value: { objectId: "o", field: one, unknown } } },
    ...fields("a").map((field) => set("o", field)),
    { ...drag("o", "", 1), unknown },
    { kind: { case: "setPoint", value: { objectId: "o", from, point, unknown } } },
    { kind: { case: "setPoint", value: { objectId: "o", from: oddFrom, point } } },
    { kind: { case: "setPoint", value: { objectId: "o", from, point: oddPoint } } },
    { ...reorder("o", "", "90"), unknown },
    { kind: { case: "setOrder", value: { objectId: "o", from, order, unknown } } },
    { kind: { case: "setOrder", value: { objectId: "o", from: oddFrom, order } } },
    { ...move("o", "", ""), unknown },
    { kind: { case: "move", value: { objectId: "o", place, point, unknown } } },
    { kind: { case: "move", value: { objectId: "o", from: oddFrom, place, point } } },
    { kind: { case: "move", value: { objectId: "o", place: oddPlace, point } } },
    { kind: { case: "move", value: { objectId: "o", place, point: oddPoint } } },
    ...[{ place: oddPlace }, { point: oddPoint }].map((odd): Change => ({
      kind: {
        case: "create",
        value: { objectId: "odd", type: "t", ...atTop, fields: [], ...odd },
      },
    })),
    { ...remove("o"), unknown },
    { kind: { case: "delete", value: { objectId: "o", from: oddFrom } } },
    { kind: { case: "delete", value: { objectId: "o", from: fromTop, unknown } } },
  ];

  return [
    ...changes.map((change, at) => proposal(at + 2, [change])),
    proposal(changes.length + 2, [create("last", "t", [])], "A", { unknown }),
    proposal(changes.length + 3, [], "A", { unknown }),
  ];
};

const unknownParts: ReadonlyArray<Op> = [
  decide([proposal(1, [create("o", "t", [textField("a", "v")])])]),
  stored,
  ...strangeProposals().flatMap((one) => [preview([one]), decide([one])]),
];

const isSmall = (what: StrangeInput): boolean =>
  what.startsWith("unknown_in") || isBadFrame(what) || isBadChange(what);

const strangeParts: ReadonlyArray<Op> = [
  decide([proposal(1, [create("o", "t", [])])]),
  ...strangeInputs.filter(isSmall).map((what): Op => ({ tag: "strange", what })),
  stored,
];

const twoFields = [textField("a", "v"), one];

const toDamage = (at: number): ReadonlyArray<Proposal> => [
  proposal(2 * at + 1, [create(`o${at}`, "t", twoFields), create(`d${at}`, "t", twoFields)]),
  proposal(2 * at + 2, [
    set(`o${at}`, textField("a", "w")),
    set(`o${at}`, textField("b", "w")),
    remove(`d${at}`),
    create(`card${at}`, "t", [one]),
  ]),
];

const load = (op: Partial<Extract<Op, { tag: "load" }>>): InputOp => ({
  tag: "load",
  proposals: toDamage(0),
  damage: "none",
  afterOff: 0,
  ...op,
});

const interrupt = (copy: Target, by: InputOp): Op => ({
  tag: "interrupt",
  copy,
  by,
  isLong: copy === "changes",
});

const small = (number: number): Change => create(`small${number}`, "t", []);

const unreadable: ReadonlyArray<StrangeInput> = [
  "cut_short",
  "empty",
  "kind",
  "drop_reason",
  "copy",
  "unknown_in_input",
  "unknown_in_changes",
  "too_many_fields",
];

/** Takes the numbers from `number` to `number + 2`. An answer to `changes` must be a long one. */
export const eachInputDuring = (copy: Target, number: number): ReadonlyArray<Op> => {
  const first = [proposal(number, [small(number)])];
  const second = [proposal(number + 1, [small(number + 1)])];
  const third = [proposal(number + 2, [small(number + 2)])];

  return [
    interrupt(copy, preview(first)),
    interrupt(copy, preview([])),
    interrupt(copy, decide(first)),
    interrupt(copy, { tag: "dropped", headOff: 0, answer: "forget" }),
    interrupt(copy, decide(second)),
    interrupt(copy, stored),
    interrupt(copy, load({ proposals: third })),
    ...unreadable.map((what) => interrupt(copy, { tag: "strange", what })),
  ];
};

const longObject: ReadonlyArray<Proposal> = [
  proposal(1, [
    create(
      "o",
      "t",
      Array.from({ length: 150 }, (_, at) => ({ ...one, name: `x${String(at).padStart(3, "0")}` })),
    ),
  ]),
  proposal(2, [remove("o")]),
];

const lateFields: ReadonlyArray<Op> = [
  decide(longObject.slice(0, 1)),
  stored,
  decide([proposal(2, [set("o", textField("x064", "w")), set("o", textField("x149", "w"))])]),
  ...kept,
];

const again = (number: number, id = "gone"): ReadonlyArray<Proposal> => [
  proposal(number, [create(id, "t", [])]),
];

const deletedAgain: ReadonlyArray<Proposal> = [
  proposal(20, [create("other", "t", [])]),
  proposal(21, [remove("other")]),
  proposal(22, [create("third", "t", [])]),
];

const comesBack: ReadonlyArray<Op> = [
  decide(again(1)),
  stored,
  decide([proposal(2, [remove("gone")])]),
  stored,
  decide(again(3)),
  preview(again(4)),
  interrupt("confirmed", decide(again(5))),
  { tag: "restart", landed: false, chunk: 0 },
  decide(again(6)),
  preview(again(7)),
  interrupt("confirmed", decide(again(8))),
  load({ proposals: deletedAgain, damage: "created_deleted_id" }),
  load({ proposals: deletedAgain }),
  decide(again(23, "other")),
];

const large = (value: number): Field => ({ name: "x", value: valueOf({ case: "whole", value }) });

const largeNumbers: ReadonlyArray<Op> = [
  decide([proposal(1, [create("o", "t", [large(2 ** 40 + 1)])])]),
  ...kept,
  preview([proposal(2, [set("o", large(2 ** 41 + 3))])]),
  ask,
  decide([proposal(2, [set("o", large(2 ** 41 + 3))])]),
  ...kept,
];

const longText = "x".repeat(valueLimit);
const longData = new Uint8Array(valueLimit).fill(1);

const longValues: ReadonlyArray<Op> = [
  decide([
    proposal(1, [
      create("o", "t", [
        textField("text", longText),
        { name: "data", value: valueOf({ case: "data", value: longData }) },
      ]),
      set("o", { name: "data", value: valueOf({ case: "data", value: longData.with(-1, 2) }) }),
    ]),
  ]),
  ...kept,
];

const isOfFrame = (kind: Damage): boolean => frameDamages.some((name) => name === kind);

export const placeCases: Readonly<Record<string, ReadonlyArray<Op>>> = {
  "a text that other rules would change, in every place": texts,
  "an unknown part in each place of an edit": unknownParts,
  "an unknown part and a wrong author or time in an input": strangeParts,
  "each damage of an entry, loaded into a new core": [
    ...damages
      .filter((kind) => kind !== "none" && kind !== "created_deleted_id" && !isOfFrame(kind))
      .map((damage, at) => load({ proposals: toDamage(at + 1), damage })),
    load({}),
  ],
  "a deleted id that is created again": comesBack,
  "changes of fields after the first 64": lateFields,
  "text and bytes as long as a value can be": longValues,
  "a number of more than 32 bits that is replaced": largeNumbers,
  "a log that ends with the largest number": [
    { tag: "log", first: lastNumber - 4, count: 2 },
    { tag: "log", first: lastNumber - 2, count: 3 },
    { tag: "restart", landed: false, chunk: 0 },
  ],
  "each input between two pages": [
    decide([
      proposal(
        1,
        ["a", "b", "c", "d", "e", "f", "g", "h"].map((id) => create(id, "t", [])),
      ),
    ]),
    stored,
    ...badTurns.map((turn): Op => ({ tag: "read", copy: "confirmed", turn })),
    ...eachInputDuring("confirmed", 2),
    ...eachInputDuring("shown", 5),
    ...eachInputDuring("decided", 8),
  ],
  "a damaged field at the end of a long object that is deleted": [
    ...lateDamages.map((damage) => load({ proposals: longObject, damage })),
    load({ proposals: longObject }),
  ],
  "a position that is only wrong above 8 or 32 bits": [
    load({ afterOff: 2 ** 8 }),
    load({ afterOff: 2 ** 32 }),
    load({}),
    load({ afterOff: 2 ** 8 }),
    load({ afterOff: 2 ** 32 }),
  ],
};
