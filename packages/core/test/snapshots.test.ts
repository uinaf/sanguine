import {
  type Author,
  decodeSnapshotPart,
  type Earlier,
  encodeSnapshotPart,
  RunStage,
  type SnapshotPart,
  type SnapshotRun,
} from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { GrantSource, type CoreInputKind } from "../gen/core.ts";
import { ask, type Core } from "../src/core.ts";
import {
  asks,
  authorOf,
  brief,
  bytesOf,
  create,
  created,
  decide,
  deleted,
  digestOf,
  edit,
  endRun,
  entry,
  fieldSet,
  givePart,
  load,
  loadPart,
  nameOfAuthor,
  newCore,
  object,
  type Plain,
  plain,
  preview,
  read,
  remove,
  seenUpTo,
  set,
  startRun,
  stored,
  take,
  takeAll,
  undoRun,
  view,
} from "./words.ts";

const comparePart = (part: Uint8Array): CoreInputKind => ({ case: "comparePart", value: { part } });

function answerTo(core: Core, part: Uint8Array): { equal: boolean; more: boolean } {
  const output = ask(core, comparePart(part));

  if (output.case !== "compared") {
    throw new Error(`the core gave ${output.case} and did not compare`);
  }

  const { equal, more } = output.value;

  return { equal, more };
}

const compared = (core: Core, part: Uint8Array): boolean => answerTo(core, part).equal;

function decoded(bytes: Uint8Array): SnapshotPart {
  const part = decodeSnapshotPart(bytes);

  if (!part.ok) {
    throw new Error("the core gave a part that the schema refuses");
  }

  return part.value;
}

function encoded(part: Partial<SnapshotPart>): Uint8Array {
  const made = encodeSnapshotPart({
    format: 2,
    position: 2,
    number: 0,
    more: false,
    writers: [],
    objects: [],
    deletedIds: [],
    clients: [],
    ends: [],
    runs: [],
    forgottenRun: 0,
    ...part,
  });

  if (!made.ok) {
    throw new Error(`the test made a wrong part: ${JSON.stringify(made.refusal)}`);
  }

  return made.bytes;
}

type Written = readonly [value: Plain, writer: string, position: number];

function joined(parts: ReadonlyArray<Uint8Array>) {
  const objects: Record<string, Record<string, Written>> = {};
  const saved: Record<string, Array<string>> = {};
  const runs: Record<string, { stage: string; earlier: Array<string> }> = {};
  const deletedIds: Array<string> = [];

  for (const part of parts.map(decoded)) {
    const nameAt = (at: number): string => {
      const author: Author | undefined = part.writers[at - 1];

      return author ? nameOfAuthor(author) : "nobody";
    };

    for (const { id, fields } of part.objects) {
      objects[id] = Object.fromEntries(
        fields.map(({ name, value, writer, position }) => [
          name,
          [plain(value), nameAt(writer), position],
        ]),
      );
    }

    deletedIds.push(...part.deletedIds);

    for (const client of part.clients) {
      (saved[`${client.clientId} from ${client.floor}`] ??= []).push(
        ...client.saved.map(({ number, position }) => `${number} at ${position}`),
      );
    }

    for (const run of part.runs) {
      const name = nameAt(run.author);
      const stage = Object.entries(RunStage).find(([, known]) => known === run.stage)?.[0] ?? "?";

      (runs[name] ??= { stage, earlier: [] }).earlier.push(
        ...run.earlier.map(({ objectId, kind }) =>
          kind.case === "field"
            ? `${objectId}.${kind.value.name} was ${kind.value.value ? String(plain(kind.value.value)) : "not there"} by ${nameAt(kind.value.writer)}`
            : `${objectId}: ${kind.case}`,
        ),
      );
    }
  }

  return { objects, deletedIds, saved, runs };
}

function save(core: Core, head: number, ...proposals: ReadonlyArray<ReturnType<typeof edit>>) {
  ask(core, decide(...proposals));

  return brief(core, stored(head));
}

const first = entry("A1/x", "ann", [created("card", { x: 1 })]);
const second = entry("A2/x", "ann", [created("note")]);

const third = entry("A4/x", "ann", [fieldSet("card", "x", 5, 1, "ann"), deleted(object("note"))]);

const placedAt = (position: number) => ({
  ...{ place: { parentId: "", order: Uint8Array.of(0x80) }, placeWriter: 1 },
  ...{ placePosition: position, point: { x: 0, y: 0 }, pointWriter: 1, pointPosition: position },
});

const byHand = [
  encoded({
    more: true,
    writers: [authorOf("ann")],
    objects: [
      {
        id: "card",
        type: "card",
        fields: [
          { name: "x", value: { kind: { case: "whole", value: 1 } }, writer: 1, position: 1 },
        ],
        gonePosition: 0,
        ...placedAt(1),
      },
    ],
  }),
  encoded({
    number: 1,
    more: true,
    writers: [authorOf("ann")],
    objects: [{ id: "note", type: "card", fields: [], gonePosition: 0, ...placedAt(2) }],
  }),
  encoded({
    number: 2,
    clients: [
      {
        clientId: "A",
        floor: 1,
        saved: [
          { number: 1, digest: digestOf("x"), position: 1 },
          { number: 2, digest: digestOf("x"), position: 2 },
        ],
      },
    ],
  }),
] as const;

const emptyRun = (author: number): SnapshotRun => ({
  ...{ author, stage: RunStage.open, closedAt: 0, tooOld: false, earlier: [] },
  undoSize: 1024 + 2 * 160,
  undoItems: 2,
});

const deletedCard: Earlier = {
  objectId: "card",
  kind: {
    case: "object",
    value: {
      ...{ id: "card", type: "card", fields: [] },
      place: { parentId: "", order: Uint8Array.of(128) },
      placeWriter: 2,
      point: { x: 0, y: 0 },
      pointWriter: 2,
    },
  },
};

const ancestors: Earlier = {
  objectId: "card",
  kind: { case: "ancestors", value: { ancestors: [], deletedAt: 3, deletedChange: 0 } },
};

test.each([false, true])(
  "the next run exposes missing ancestors, across parts: %s",
  async (cut) => {
    const bot = authorOf("bot 2/ann");
    const next = authorOf("cat 4/ann");

    const start = {
      position: 5,
      more: true,
      deletedIds: ["card"],
      writers: [bot, authorOf("ann")],
    };

    const run = {
      ...emptyRun(1),
      undoSize: 1024 + 3 * 160 + 160 + 4 + 4 + 4,
      undoItems: 4,
    };

    for (const complete of [true, false]) {
      const core = await newCore();
      const earlier = complete && !cut ? [deletedCard, ancestors] : [deletedCard];
      const first = { ...run, earlier };

      if (cut) {
        expect(brief(core, loadPart(encoded({ ...start, runs: [first] })))).toBe("nothing");
      }

      const part = cut
        ? encoded({
            position: 5,
            number: 1,
            more: true,
            writers: complete ? [bot, next] : [next],
            runs: complete ? [{ ...run, earlier: [ancestors] }, emptyRun(2)] : [emptyRun(1)],
          })
        : encoded({ ...start, writers: [...start.writers, next], runs: [first, emptyRun(3)] });

      expect(brief(core, loadPart(part))).toBe(complete ? "nothing" : "fault badPart");
    }
  },
);

test("a second empty half contradicts the first as soon as its part arrives", async () => {
  const bot = authorOf("bot 2/ann");
  const ann = authorOf("ann");

  const order: Earlier = {
    objectId: "card",
    kind: { case: "order", value: { order: new Uint8Array(), writer: 0 } },
  };

  const empty: Earlier = { objectId: "card", kind: { case: "point", value: { writer: 0 } } };

  const point: Earlier = {
    objectId: "card",
    kind: { case: "point", value: { point: { x: 1, y: 2 }, writer: 2 } },
  };

  const run = {
    ...emptyRun(1),
    undoSize: 1024 + 3 * 160 + 64 + 4 + 48 + 64 + 32,
    undoItems: 4,
  };

  const start = { position: 5, deletedIds: ["card"], writers: [bot], more: true };
  const first = encoded({ ...start, runs: [{ ...run, earlier: [order] }] });

  const second = encoded({
    position: 5,
    number: 1,
    more: true,
    writers: [bot],
    runs: [{ ...run, earlier: [empty] }],
  });

  const together = encoded({ ...start, runs: [{ ...run, earlier: [order, empty] }] });

  const valid = encoded({
    ...start,
    more: false,
    writers: [bot, ann],
    runs: [{ ...run, earlier: [order, point] }],
  });

  const checker = await newCore();

  expect(brief(checker, loadPart(valid))).toBe("nothing");
  expect(brief(checker, comparePart(together))).toBe("fault badPart");
  expect(answerTo(checker, first)).toEqual({ equal: true, more: true });
  expect(answerTo(checker, second)).toEqual({ equal: false, more: true });

  const core = await newCore();

  expect(brief(core, loadPart(together))).toBe("fault badPart");
  expect(brief(core, loadPart(first))).toBe("nothing");
  expect(brief(core, loadPart(second))).toBe("fault badPart");

  const next = encoded({
    position: 5,
    number: 1,
    more: true,
    writers: [authorOf("cat 4/ann")],
    runs: [emptyRun(1)],
  });

  for (const half of [order, empty]) {
    const undoSize = 1024 + 2 * 160 + 64 + 4 + (half === order ? 48 + 64 : 32);
    const alone = { ...run, undoSize, undoItems: 3, earlier: [half] };

    expect(brief(core, loadPart(encoded({ ...start, runs: [alone] })))).toBe("nothing");
    expect(brief(core, loadPart(next))).toBe("fault badPart");
  }

  const complete = encoded({
    position: 5,
    number: 1,
    writers: [bot, ann],
    runs: [{ ...run, earlier: [point] }],
  });

  expect(brief(core, loadPart(first))).toBe("nothing");
  expect(brief(core, loadPart(complete))).toBe("nothing");
});

async function loaded(...entries: ReadonlyArray<Uint8Array>): Promise<Core> {
  const core = await newCore();

  expect(brief(core, load(0, ...entries))).toBe("nothing");

  return core;
}

test("a core opens from parts, and refuses everything else until the last one", async () => {
  const core = await newCore();

  expect(brief(core, loadPart(byHand[0]))).toBe("nothing");

  const proposed = edit("A1/x", "ann", []);

  const grant = (source: number): CoreInputKind => ({
    case: "decide",
    value: {
      proposals: [proposed],
      heldIds: [],
      savedAt: 1000,
      access: { grants: [{ source, passPosition: 0 }] },
    },
  });

  expect(brief(core, grant(3))).toBe("fault unreadable");
  expect(brief(core, grant(0))).toBe("fault opening");

  const endAccess = {
    case: "endAccess",
    value: {
      personId: "ann",
      endsRuns: true,
      requestId: new Uint8Array(16),
      by: "admin",
      savedAt: 1000,
    },
  } as const;

  for (const input of [read("confirmed"), decide(), preview(), givePart(0), load(0), endAccess]) {
    expect(brief(core, input)).toBe("fault opening");
  }

  expect(brief(core, loadPart(byHand[2]))).toBe("fault badPart");
  expect(brief(core, loadPart(byHand[1]))).toBe("fault badPart");
  expect(brief(core, read("confirmed"))).toBe("fault opening");

  for (const part of byHand) {
    expect(brief(core, loadPart(part))).toBe("nothing");
  }

  expect(view(core, "confirmed").whole.head).toBe(2);
  expect(brief(core, load(2, bytesOf(third)))).toBe("nothing");
  expect(view(core, "confirmed")).toEqual(
    view(await loaded(...[first, second, third].map(bytesOf)), "confirmed"),
  );
  expect(brief(core, loadPart(byHand[0]))).toBe("fault wrongPosition");
});

test("a core compares parts that somebody else has cut", async () => {
  const core = await loaded(bytesOf(first), bytesOf(second));

  expect(byHand.map((part) => compared(core, part))).toEqual([true, true, true]);
  expect(brief(core, comparePart(byHand[1]))).toBe("fault readInterrupted");
  expect(compared(core, byHand[0])).toBe(true);
  expect(brief(core, comparePart(byHand[2]))).toBe("fault readInterrupted");
  expect(brief(core, comparePart(Uint8Array.of(1)))).toBe("fault badPart");

  expect(brief(core, load(2, bytesOf(third)))).toBe("nothing");
  expect(compared(core, byHand[0])).toBe(false);
});

test("only `more` in the answer tells a host that the last part is missing", async () => {
  const core = await loaded(bytesOf(first), bytesOf(second));

  expect(byHand.map((part) => answerTo(core, part))).toEqual([
    { equal: true, more: true },
    { equal: true, more: true },
    { equal: true, more: false },
  ]);

  expect(brief(core, load(2, bytesOf(third)))).toBe("nothing");
  expect(answerTo(core, byHand[0])).toEqual({ equal: false, more: true });
});

test("a last part that comes too early is not equal", async () => {
  const core = await loaded(bytesOf(first), bytesOf(second));

  const early = encoded({ ...decoded(byHand[1]), more: false });

  expect([byHand[0], early].map((part) => compared(core, part))).toEqual([true, false]);
});

const cards = 30;
const words = "w".repeat(20_000);
const cardId = (at: number): string => `card ${String(at).padStart(2, "0")}`;
const all = Array.from({ length: cards }, (_, at) => at);

async function largeCanvas(): Promise<Core> {
  const core = await newCore();

  for (const at of all) {
    const changes = [create(cardId(at), { x: at, y: words })];

    save(core, at + 1, edit(`A${at + 1}/x`, "ann", changes, at + 1));
  }

  save(core, cards + 1, edit("C1/x", "ben", [create("old")]));
  save(core, cards + 2, edit("C2/x", "ben", [remove("old")]));

  return core;
}

const largeObjects = Object.fromEntries(
  all.map((at) => [cardId(at), { x: [at, "ann", at + 1], y: [words, "ann", at + 1] }]),
);

test("a snapshot stays as it was at its first part, whatever is saved between two parts", async () => {
  const core = await largeCanvas();
  let head = cards + 2;

  const change = (number: number): void => {
    for (const round of [0, 1]) {
      head += 1;

      const changes = all
        .filter((at) => at !== 29 || (number === 0 && round === 0))
        .map((at) =>
          at === 29 ? remove(cardId(at)) : set(cardId(at), "x", 1000 * (number + 1) + round),
        );

      const who = `B${head}/x`;

      expect(save(core, head, edit(who, "ben", changes, head))).toBe(`B${head} saved at ${head}`);
    }

    head += 1;
    save(
      core,
      head,
      edit(`A${head}/x`, "ann", [create(`card ${number}9 new`), create(`a${number}`)], head),
    );
  };

  const parts = takeAll(core, change);

  expect(parts.length).toBe(3);
  expect(parts.map((part) => decoded(part).position)).toEqual([32, 32, 32]);
  expect(joined(parts)).toEqual({
    objects: largeObjects,
    deletedIds: ["old"],
    saved: { "A from 30": ["30 at 30"], "C from 1": ["1 at 31", "2 at 32"] },
    runs: {},
  });

  const opened = await newCore();

  for (const part of parts) {
    expect(brief(opened, loadPart(part))).toBe("nothing");
  }

  expect(joined(takeAll(opened))).toEqual(joined(parts));
});

test.for([
  ["ends", endRun(33)],
  ["is undone", undoRun(33)],
] as const)("a run that %s between two parts is open in the snapshot", async ([, request]) => {
  const core = await largeCanvas();

  save(core, 33, asks("R1/x", "bot for ann", startRun()));
  save(
    core,
    34,
    seenUpTo(33, edit("R2/x", "bot 33/ann", [set(cardId(3), "x", 7), set(cardId(29), "new", 1)])),
  );

  const parts = takeAll(core, (number) => {
    if (number === 0) {
      save(core, 35, seenUpTo(34, edit("R3/x", "bot 33/ann", [set(cardId(4), "x", 8)])));
      expect(save(core, 36, asks("C3/x", "ann", request))).toBe("C3 saved at 36");
    }
  });

  expect(joined(parts).runs).toEqual({
    "bot 33/ann": {
      stage: "open",
      earlier: ["card 03.x was 3 by ann", "card 29.new was not there by nobody"],
    },
  });
});

test("a new snapshot, a stop and a wrong number end the one before", async () => {
  const core = await largeCanvas();

  expect(brief(core, givePart(0))).toBe("part");
  expect(brief(core, { case: "stopSnapshot", value: {} })).toBe("nothing");
  expect(brief(core, givePart(1))).toBe("fault readInterrupted");

  expect(brief(core, givePart(0))).toBe("part");
  expect(brief(core, givePart(2))).toBe("fault readInterrupted");
  expect(brief(core, givePart(1))).toBe("fault readInterrupted");

  expect(brief(core, givePart(0))).toBe("part");
  save(core, 33, edit("B1/x", "ben", [set(cardId(29), "x", 5)]));
  expect(brief(core, givePart(0))).toBe("part");
  expect(joined([take(core, 1).bytes, take(core, 2).bytes]).objects[cardId(29)]?.["x"]).toEqual([
    5,
    "ben",
    33,
  ]);
});

test("a snapshot right after an undo opens, and keeps nothing for that run", async () => {
  const core = await newCore();

  const save = (at: number, asked: ReturnType<typeof edit>) => {
    ask(core, decide(asked));
    expect(ask(core, stored(at)).case).toBe("released");
  };

  save(1, edit("A1/x", "ann", [create("card", { x: 1 })]));
  save(2, asks("B1/y", "bot for ann", startRun("work")));
  save(3, seenUpTo(2, edit("B2/z", "bot 2/ann", [set("card", "x", 2)])));
  save(4, asks("A2/y", "ann", undoRun(2)));

  const opened = await newCore();

  for (const part of takeAll(core)) {
    expect(brief(opened, loadPart(part))).toBe("nothing");
  }

  expect(view(opened, "confirmed").whole.objects).toEqual(view(core, "confirmed").whole.objects);
  expect(brief(opened, decide(asks("A3/x", "ann", undoRun(2))))).toBe("A3 undone at 4");
  expect(brief(opened, decide(asks("C1/x", "ben", undoRun(2))))).toBe("C1 undone at 4");
});

const accessEnd = (personId: string, endsRuns: boolean, number: number) =>
  bytesOf({
    format: 6,
    savedAt: 1000,
    writers: [],
    kind: {
      case: "accessEnded",
      value: { personId, endsRuns, by: "admin", requestId: new Uint8Array(16).fill(number) },
    },
  });

test("S16: two agents closed together survive a newer access change and separate undos", async () => {
  const source = await newCore();
  const first = asks("A1/a", "pip for ann", startRun());
  const second = asks("B1/b", "moss for ann", startRun());
  expect(brief(source, decide(first, second))).toBe("2 to store after 0");
  ask(source, stored(2));
  const leaf = edit("A2/c", "pip 1/ann", [create("leaf")]);
  const moth = edit("B2/d", "moss 2/ann", [create("moth")]);
  expect(brief(source, decide(leaf, moth))).toBe("2 to store after 2");
  ask(source, stored(4));
  expect(brief(source, load(4, accessEnd("ann", true, 5), accessEnd("ann", false, 6)))).toBe(
    "nothing",
  );

  const bytes = take(source, 0).bytes;
  const part = decoded(bytes);
  expect(part.ends).toEqual([{ personId: "ann", position: 6 }]);
  expect(part.runs.map(({ stage, closedAt }) => [stage, closedAt])).toEqual([
    [RunStage.ended, 5],
    [RunStage.ended, 5],
  ]);
  expect(compared(source, bytes)).toBe(true);

  for (const ends of [[], [{ personId: "ben", position: 6 }], [{ personId: "ann", position: 3 }]]) {
    expect(brief(await newCore(), loadPart(encoded({ ...part, ends })))).toBe("fault badPart");
  }

  const opened = await newCore();
  expect(brief(opened, loadPart(bytes))).toBe("nothing");

  for (const core of [source, opened]) {
    const late = edit("B3/e", "moss 2/ann", [create("late")]);
    expect(brief(core, decide(late))).toBe("B3 refused runEnded");
    expect(brief(core, decide(asks("C1/f", "ben", undoRun(2))))).toBe("1 to store after 6");
    expect(brief(core, stored(7))).toBe("C1 saved at 7");
    expect(view(core, "confirmed").whole.objects.map(({ id }) => id)).toEqual(["leaf"]);
    expect(brief(core, decide(asks("C2/g", "ben", undoRun(1))))).toBe("1 to store after 7");
    expect(brief(core, stored(8))).toBe("C2 saved at 8");
    expect(view(core, "confirmed").whole.objects).toEqual([]);
  }

  expect(takeAll(opened)).toEqual(takeAll(source));
});

test("S16: a snapshot keeps the latest end for each person and protects their agents", async () => {
  const core = await newCore();
  expect(
    brief(
      core,
      decide(asks("A1/x", "bot for ann", startRun()), asks("B1/y", "bot for ben", startRun())),
    ),
  ).toBe("2 to store after 0");
  ask(core, stored(2));
  expect(
    brief(
      core,
      load(2, accessEnd("ben", false, 3), accessEnd("ann", true, 4), accessEnd("ann", false, 5)),
    ),
  ).toBe("nothing");
  const bytes = take(core, 0).bytes;
  const part = decoded(bytes);
  const ann = { personId: "ann", position: 5 };
  const ben = { personId: "ben", position: 3 };
  expect(part.ends).toEqual([ann, ben]);
  expect(part.runs.map(({ stage }) => stage)).toEqual([RunStage.ended, RunStage.open]);
  expect(compared(core, bytes)).toBe(true);
  expect(compared(core, encoded({ ...part, ends: [{ ...ann, position: 4 }, ben] }))).toBe(false);

  for (const ends of [[ann, ann], [ben, ann], [{ ...ann, position: 6 }]]) {
    expect(brief(await newCore(), loadPart(encoded({ ...part, ends })))).toBe("fault badPart");
  }

  const opened = await newCore();
  expect(brief(opened, loadPart(bytes))).toBe("nothing");

  const can = {
    canView: true,
    canEdit: true,
    canAdmin: false,
    canApprove: false,
    canExport: false,
    canComment: false,
    canSuggest: false,
  };

  const propose = (passPosition: number) =>
    brief(opened, {
      case: "decide",
      value: {
        proposals: [edit("A2/z", "bot 1/ann", [create("card")])],
        savedAt: 1001,
        heldIds: [],
        access: { grants: [{ can, source: GrantSource.signed, passPosition }] },
      },
    });

  expect(propose(4)).toBe("fault accessEnded");
  expect(propose(5)).toBe("A2 refused runEnded");
  expect(brief(opened, decide(edit("B2/z", "bot 2/ben", [create("other")])))).toBe(
    "1 to store after 5",
  );
});

test("S16: later ends cannot enter a snapshot between its parts", async () => {
  const core = await largeCanvas();
  expect(brief(core, load(32, accessEnd("ann", false, 33)))).toBe("nothing");

  const parts = takeAll(core, (number) => {
    if (number === 0) {
      expect(brief(core, load(33, accessEnd("ben", true, 34), accessEnd("ann", true, 35)))).toBe(
        "nothing",
      );
      expect(brief(core, load(35, accessEnd("ann", false, 36)))).toBe("nothing");
    }
  });

  expect(parts.flatMap((part) => decoded(part).ends)).toEqual([{ personId: "ann", position: 33 }]);
  expect(takeAll(core).flatMap((part) => decoded(part).ends)).toEqual([
    { personId: "ann", position: 36 },
    { personId: "ben", position: 34 },
  ]);
});
