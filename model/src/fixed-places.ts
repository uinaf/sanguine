import { damages, strangeField } from "./damage.ts";
import type { Change, Field, Proposal } from "./messages.ts";
import type { Op } from "./run.ts";
import { nothing, valueOf } from "./values.ts";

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
  kind: { case: "create", value: { objectId, type, fields } },
});

const set = (objectId: string, field: Field): Change => ({
  kind: { case: "setField", value: { objectId, field } },
});

const remove = (objectId: string): Change => ({ kind: { case: "delete", value: { objectId } } });

const textField = (name: string, value: string): Field => ({
  name,
  value: valueOf({ case: "text", value }),
});

const one: Field = { name: "x", value: valueOf({ case: "whole", value: 1 }) };

const stored: Op = { tag: "stored", headOff: 0 };

const decide = (proposals: ReadonlyArray<Proposal>): Op => ({ tag: "decide", proposals });

const preview = (proposals: ReadonlyArray<Proposal>): Op => ({ tag: "preview", proposals });

const kept: ReadonlyArray<Op> = [stored, { tag: "restart", landed: false, chunk: 0 }];

const texts: ReadonlyArray<Op> = [
  preview([proposal(1, [create(text, text, [textField(text, text)])], text)]),
  decide([proposal(1, [create(text, text, [textField(text, text)])], text)]),
  ...kept,
  preview([
    proposal(1, [create("new", "t", [])], text),
    proposal(2, [set(text, textField(text, other)), set(text, textField(other, text))], text),
  ]),
  decide([proposal(2, [set(text, textField(text, other))], text)]),
  ...kept,
  decide([proposal(3, [set(text, textField(text, text))], text)]),
  ...kept,
  preview([proposal(4, [remove(text)], text)]),
  decide([proposal(4, [remove(text)], text)]),
  ...kept,
];

const unknown = strangeField;

const strangeProposals = (): ReadonlyArray<Proposal> => {
  const fields = (name: string): ReadonlyArray<Field> => [
    { name, value: nothing, unknown },
    { name, value: { ...nothing, unknown } },
    { name, value: valueOf({ case: "nothing", value: { unknown } }) },
  ];

  const changes: ReadonlyArray<Change> = [
    { ...create("n0", "t", []), unknown },
    { kind: { case: "create", value: { objectId: "n1", type: "t", fields: [], unknown } } },
    ...fields("x").map((field, at) => create(`n${at + 2}`, "t", [field])),
    { ...set("o", one), unknown },
    { kind: { case: "setField", value: { objectId: "o", field: one, unknown } } },
    ...fields("a").map((field) => set("o", field)),
    { ...remove("o"), unknown },
    { kind: { case: "delete", value: { objectId: "o", unknown } } },
  ];

  return [
    ...changes.map((change, at) => proposal(at + 2, [change])),
    proposal(changes.length + 2, [create("last", "t", [])], "A", { unknown }),
  ];
};

const unknownParts: ReadonlyArray<Op> = [
  decide([proposal(1, [create("o", "t", [textField("a", "v")])])]),
  stored,
  ...strangeProposals().flatMap((one) => [preview([one]), decide([one])]),
];

const twoFields = [textField("a", "v"), one];

const toDamage: ReadonlyArray<Proposal> = [
  proposal(1, [create("o", "t", twoFields), create("d", "t", twoFields)]),
  proposal(2, [
    set("o", textField("a", "w")),
    set("o", textField("b", "w")),
    remove("d"),
    create("card", "t", [one]),
  ]),
];

const load = (op: Partial<Extract<Op, { tag: "load" }>>): Op => ({
  tag: "load",
  proposals: toDamage,
  damage: "none",
  afterOff: 0,
  ...op,
});

export const placeCases: Readonly<Record<string, ReadonlyArray<Op>>> = {
  "a text that other rules would change, in every place": texts,
  "an unknown part in each place of an edit": unknownParts,
  "each damage of an entry, loaded into a new core": [
    ...damages.filter((kind) => kind !== "none").map((damage) => load({ damage })),
    load({}),
  ],
  "a position that is only wrong above 8 or 32 bits": [
    load({ afterOff: 2 ** 8 }),
    load({ afterOff: 2 ** 32 }),
    load({}),
    load({ afterOff: 2 ** 8 }),
    load({ afterOff: 2 ** 32 }),
  ],
};
