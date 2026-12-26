import { expect, test } from "vite-plus/test";
import { configOf, queueCases } from "../queue/cases.ts";
import { queueModel } from "../queue/model.ts";
import { guards, keptKind } from "../queue/state.ts";
import type { Evidence, Given, State } from "../queue/state.ts";
import { queueStories } from "../queue/stories.ts";
import { testCases } from "./cases.ts";

testCases(queueCases, queueStories, guards);

const old: Given = { name: "old", kind: "older undo", random: "r", digest: "d", run: 1 };
const edit: Given = { ...old, name: "edit", kind: "older edit" };
const start: Given = { name: "start", kind: "start" };
const undo: Given = { name: "undo", kind: "undo" };
const record: Evidence = { original: "old", digest: "d", history: 1, belongs: true };
const look = "the page looks at the closed tabs";
const reload = "the connection ends and comes back";

const page = (setting: Parameters<typeof configOf>[0]) => {
  const model = queueModel(configOf(setting, []));
  const actions = (state: State) => model.steps(state).map((step) => step.name);

  const play = (state: State, ...names: Array<string>): State =>
    names.reduce((before, name) => {
      const step = model.steps(before).find((one) => one.name === name);

      if (!step) {
        throw new Error(`${name} missing from ${actions(before).join(", ")}`);
      }

      expect(model.broken(step.next)).toEqual([]);

      return step.next;
    }, state);

  const held = (state: State) => {
    expect(actions(state)).not.toContain("the page sends start");
    expect(actions(state)).not.toContain("the page sends undo");
  };

  return { initial: model.start, play, actions, held };
};

test.for([old, edit])("a saved answer and the reported position do not prove $name", (item) => {
  const { initial, play, held, actions } = page({
    own: [item, start, undo],
    faults: { jump: 1, forget: 1 },
  });

  const asked = play(initial, look, `the page asks for ${item.name}`);
  const answer = `the page hears "saved" about ${item.name}`;
  const entry = "the page gets the entry of unrelated";

  const pending: State = {
    ...asked,
    wire: [],
    answers: [
      { name: item.name, what: "question", says: "saved", replyTo: { random: "r", number: 1 } },
    ],
    log: [...asked.log, { name: "unrelated", undoes: 1 }],
  };

  for (const state of [play(pending, entry, answer), play(pending, answer, entry)]) {
    held(state);
    const back = play(state, "the page comes back after a long time and gets the whole canvas");
    held(back);
    expect(back.items[0]?.isOwed).toBe(true);
    expect(actions(play(back, `the person drops ${item.name}`))).toContain("the page sends start");
  }
});

test("an unsolicited conflict or a reply to another question settles nothing", () => {
  const { initial, play, held } = page({ own: [old, start, undo] });
  const ready = play(initial, look);
  const asked = play(ready, "the page asks for old");

  for (const [state, random, number] of [
    [ready, "r", 1],
    [asked, "s", 1],
    [asked, "r", 2],
  ] as const) {
    const answers = [
      { name: "old", what: "question", says: "different content", replyTo: { random, number } },
    ] as const;

    held(play({ ...state, answers }, 'the page hears "different content" about old'));
  }
});

test("one untyped change holds the entire kept edit; only the undo click supplies its meaning", () => {
  for (const kind of [
    keptKind({ kind: "change", changes: ["create", "untyped"] }, 2),
    keptKind({ kind: "undo" }, 1),
    keptKind({ kind: "undo", mark: 1 }, 2),
    keptKind({ kind: "undo", mark: 2 }, 1),
  ]) {
    const { initial, play, held, actions } = page({
      own: [{ ...old, kind, state: "sent" }, start, undo],
      faults: { drop: 1 },
    });

    const after = play(initial, look, "the page asks for old", reload);
    held(after);
    expect(actions(after)).toEqual(["the page asks for old"]);
    expect(after.items[0]).toMatchObject({ name: "old", random: "r", digest: "d", fromBytes: "d" });

    const miss = play(
      after,
      "the page asks for old",
      'the server says "not in the log" about old',
      'the page hears "not in the log" about old',
    );

    held(miss);
    expect(actions(miss)).not.toContain("the page sends old");
  }

  expect(keptKind({ kind: "change", changes: ["create"] }, 2)).toBe("change");
  expect(keptKind({ kind: "change", changes: ["typed"] }, 2)).toBe("change");
  expect(keptKind({ kind: "undo", mark: 2 }, 2)).toBe("undo");
  expect(keptKind({ kind: "start" }, 2)).toBe("start");
  expect(keptKind({ kind: "Stop" }, 2)).toBe("Stop");
});

test("only one installed record can prove the original bytes and identity", () => {
  const { initial, play, held, actions } = page({
    own: [{ ...old, state: "saved, and its entry is not there" }, start, undo],
  });

  const missing = [
    { ...record, original: "other" },
    { ...record, digest: "other" },
    { ...record, history: 2 },
    { ...record, belongs: false },
  ];

  for (const installed of [[], missing]) {
    held(play({ ...initial, installed }, look));
    held(
      play(
        {
          ...initial,
          log: [...initial.log, { name: "old", undoes: 1 }],
          read: 2,
          skipped: 2,
          installed,
        },
        look,
      ),
    );
  }

  const corrupt = initial.items.map((item) => ({ ...item, fromBytes: "changed" }));
  held(play({ ...initial, items: corrupt, installed: [record] }, look));
  expect(actions(play({ ...initial, installed: [record] }, look))).toContain(
    "the page sends start",
  );
  const tail = { ...initial, log: [...initial.log, { name: "renumbered", evidence: record }] };
  expect(actions(play(tail, look, "the page gets the entry of renumbered"))).toContain(
    "the page sends start",
  );
});

test.for([old, edit])("only genuine prior ends stay final for $name", (item) => {
  for (const state of [
    "server refusal",
    "prior unknown",
    "synthetic refusal",
    "unknown",
    "open",
    "sent",
  ] as const) {
    const { initial, play, actions, held } = page({
      tab: [{ ...item, state }],
      own: [start, undo],
      faults: { drop: 1, others: 1 },
    });

    const after = play(
      initial,
      look,
      "somebody undoes the run",
      "the page gets the entry of their undo in 1",
      reload,
    );

    expect(actions(after)).not.toContain(`the page sends ${item.name}`);

    if (state === "server refusal" || state === "prior unknown") {
      expect(after.items[0]?.state).toBe(state);
      expect(actions(after)).toContain("the page sends start");
    } else {
      held(after);
      expect(actions(after).includes(`the page asks for ${item.name}`)).toBe(state !== "unknown");
    }
  }
});

test.for([old, edit])("a full tab keeps each note after dropping $name and reopening", (item) => {
  const other = item.name === old.name ? edit : old;

  const { initial, play, actions, held } = page({
    tab: [old, edit],
    own: [start, undo],
    hasRoom: false,
    faults: { forget: 2, drop: 1 },
  });

  const back = play(initial, look, `the person drops ${item.name}`, reload, look);
  held(back);
  expect(back.items.filter((one) => one.inSource && one.isHere).map((one) => one.name)).toEqual([
    other.name,
  ]);
  expect(actions(back)).not.toContain(`the page asks for ${other.name}`);
  expect(actions(play(back, `the person drops ${other.name}`))).toContain("the page sends start");
});

test("an ambiguous answer in flight stays ambiguous even after one drop", () => {
  const { initial, play, held, actions } = page({
    own: [old, start, undo],
    tab: [edit],
    closes: "later",
    conflict: "old",
    faults: { forget: 1, drop: 1 },
  });

  const ask = "the page asks for old";
  const say = 'the server says "different content" about old';
  const hear = 'the page hears "different content" about old';

  const after = play(
    initial,
    ask,
    say,
    "the other tab closes",
    look,
    "the person drops edit",
    hear,
  );

  held(after);
  expect(actions(play(after, reload, ask, say, hear))).toContain("the page sends start");
});

test("equal random bytes with different numbers allow only the matching answer", () => {
  const { initial, play, held, actions } = page({
    own: [old, start, undo],
    tab: [{ ...edit, number: 2 }],
    conflict: "edit",
    faults: { forget: 1 },
  });

  const after = play(
    initial,
    look,
    "the page asks for edit",
    'the server says "different content" about edit',
    'the page hears "different content" about edit',
  );

  held(after);
  expect(actions(play(after, "the person drops old"))).toContain("the page sends start");
});

test("a final refusal with the same number and random bytes has no outstanding question", () => {
  const { initial, play, actions } = page({
    own: [old, start],
    tab: [{ ...edit, state: "server refusal" }],
    conflict: "old",
  });

  const after = play(
    initial,
    look,
    "the page asks for old",
    'the server says "different content" about old',
    'the page hears "different content" about old',
  );

  expect(actions(after)).toContain("the page sends start");
});

test("a new owner can find the waiting request after a miss", () => {
  const { initial, play, actions } = page({
    own: [old, { ...undo, state: "sent" }, start],
    faults: { drop: 1, forget: 1 },
  });

  const ask = "the page asks for undo";

  const miss = play(
    initial,
    look,
    ask,
    'the server says "not in the log" about undo',
    'the page hears "not in the log" about undo',
  );

  const back = play(
    { ...miss, log: [...miss.log, { name: "undo" }] },
    reload,
    "the person drops old",
  );

  expect(actions(back)).not.toContain("the page sends undo");
  expect(actions(back)).not.toContain("the page sends start");

  const found = play(
    back,
    ask,
    'the server says "saved" about undo',
    'the page hears "saved" about undo',
  );

  expect(actions(found)).toContain("the page sends start");
  expect(actions(found)).not.toContain("the page sends undo");
});
