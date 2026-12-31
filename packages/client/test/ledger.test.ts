import { ask } from "@sanguine.build/core";
import type { Entry } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import {
  asks,
  create,
  created,
  decide,
  deleted,
  edit,
  ended,
  entry,
  fieldSet,
  goneLine,
  line,
  move,
  type NamedLine,
  newCore,
  object,
  readEntries,
  remove,
  seenUpTo,
  set,
  setOrder,
  setPoint,
  started,
  startRun,
  stored,
  undone,
  undoRun,
} from "../../core/test/words.ts";
import { newLedger } from "../src/ledger.ts";
import { newRunList } from "../src/run-list.ts";
import { newRuns } from "../src/runs.ts";
import { place, Plan } from "./plan.ts";

function newDice(start: number) {
  let seed = start;

  return (sides: number): number => {
    seed = (seed * 48_271) % 2_147_483_647;

    return seed % sides;
  };
}

type Dice = ReturnType<typeof newDice>;

function writeLog(dice: Dice, length: number): Array<Entry> {
  const log: Array<Entry> = [];
  const cards = new Map<string, { content: number; writer: string; isByRun: boolean }>();
  const open = new Map<number, string>();
  const over = new Map<number, string>();
  const isUndone = new Set<number>();
  const pick = <T>(all: Iterable<T>): T | undefined => [...all].at(dice([...all].length || 1));

  while (log.length < length) {
    const position = log.length + 1;
    const name = `W${position}/w`;
    const run = pick(open.keys());
    const card = pick(cards.keys());
    const now = cards.get(card ?? "");
    const writer = run === undefined || dice(3) === 0 ? "ben" : (open.get(run) ?? "ben");
    const what = dice(12);

    if (what === 0 || cards.size < 3) {
      cards.set(`c${position}`, { content: 0, writer, isByRun: false });
      log.push(entry(name, writer, [created(`c${position}`, { x: 0 })]));
    } else if (what === 1 && open.size < 4) {
      open.set(position, `robot ${position}/ann`);
      log.push(started(name, `robot ${position}/ann`, "work", dice(5)));
    } else if (what === 2 && run !== undefined) {
      over.set(run, "");
      open.delete(run);
      log.push(ended(name, "ben", run, "stopped"));
    } else if (what === 3) {
      const target = pick([...open.keys(), ...over.keys()].filter((each) => !isUndone.has(each)));

      if (target !== undefined) {
        const lines: Array<NamedLine> = [...cards].flatMap(([id, { writer, isByRun }]) =>
          isByRun && dice(2) === 0
            ? [dice(2) === 0 ? line(id, {}, { x: writer }) : line(id, { x: [0, "ann"] })]
            : [],
        );

        log.push(undone(name, "ben", target, ...lines, goneLine(`c${1 + dice(position)}`)));
        open.delete(target);
        isUndone.add(target);
      }
    } else if (what === 4 && card !== undefined && now !== undefined) {
      cards.delete(card);
      log.push(entry(name, writer, [deleted(object(card, { x: [now.content, now.writer] }))]));
    } else {
      const some = new Set([card, pick(cards.keys())].filter((id) => id !== undefined));

      const changes = [...some].flatMap((id) => {
        const was = cards.get(id);

        if (was === undefined) {
          return [];
        }

        cards.set(id, { content: position, writer, isByRun: was.isByRun || writer !== "ben" });

        return [fieldSet(id, "x", position, was.content, was.writer)];
      });

      log.push(entry(name, writer, changes));
    }
  }

  return log;
}

function newReader(log: ReadonlyArray<Entry>, ledger = newLedger()) {
  const runs = newRuns(ledger);
  let position = 0;

  return {
    runs,
    at: () => position,
    read: () => {
      const next = log[position];

      if (next !== undefined) {
        position += 1;
        runs.read(next, position);
      }
    },
  };
}

async function newRecording() {
  const core = await newCore();
  const log: Array<Entry> = [];
  const revisions = new Map<string, number>();
  const ledger = newLedger(revisions);
  const live = newRuns(ledger);

  function save(proposal: ReturnType<typeof edit>) {
    const said = ask(core, decide(proposal));

    if (said.case !== "toStore" || said.value.entries.length !== 1) {
      throw new Error(`no entry after ${log.length}: ${JSON.stringify(said)}`);
    }

    for (const entry of readEntries(said.value.entries)) {
      log.push(entry);
      live.read(entry, log.length);
    }

    ask(core, stored(log.length));
  }

  return { log, ledger, live, revisions, save };
}

test("an undo changes the observation only of objects that went back or away", async () => {
  const { log, ledger, revisions, save } = await newRecording();
  const late = newReader(log, ledger);

  save(
    edit("A1/a", "ann", [
      create("untouched"),
      create("returned"),
      create("moved"),
      create("ordered"),
      create("edited", { x: 0 }),
      create("kept"),
    ]),
  );
  save(asks("P1/p", "bot for ann", startRun()));
  save(
    seenUpTo(
      2,
      edit("P2/q", "bot 2/ann", [
        create("draft"),
        remove("returned"),
        setPoint("moved", 64),
        setOrder("ordered", "90"),
        set("edited", "x", 1),
        setPoint("kept", 128),
      ]),
    ),
  );
  save(edit("B1/b", "ben", [setPoint("kept", 192)]));
  expect(Object.fromEntries(revisions)).toEqual({
    untouched: 1,
    draft: 3,
    moved: 3,
    ordered: 3,
    edited: 3,
    kept: 4,
  });

  save(asks("A2/c", "ann", undoRun(2)));
  const after = { untouched: 1, returned: 5, moved: 5, ordered: 5, edited: 5, kept: 4 };

  expect(Object.fromEntries(revisions)).toEqual(after);

  const reopened = new Map<string, number>();
  const fresh = newReader(log, newLedger(reopened));

  while (late.at() < log.length) {
    late.read();
    fresh.read();
    expect(Object.fromEntries(revisions)).toEqual(after);
  }

  expect(Object.fromEntries(reopened)).toEqual(after);
});

const card = create("card", { ...place, title: "Cups" }, "task");

test.each([
  ["creation", card, 0, 128],
  ["creation without fields", create("card"), 0, 128],
  ["move", move("card", { x: 64, order: "90" }, ""), 64, 144],
  ["point", setPoint("card", 128), 128, 128],
  ["order", setOrder("card", "a0"), 0, 160],
] as const)(
  "a deletion after an agent's %s keeps the last object across reload",
  async (_, change, x, order) => {
    for (const restore of [false, true]) {
      const { log, ledger, live, save } = await newRecording();
      const read = newRunList(Plan);

      function check(deleted: boolean) {
        const reload = newRuns();

        log.forEach((entry, index) => reload.read(entry, index + 1));

        for (const runs of [live, reload]) {
          const state = runs.get(2)?.state;
          const kept = state?.case === "undone" ? state.kept : [];

          expect(kept).toMatchObject([{ object: "card", why: "deleted" }]);
          const gone = kept[0]?.gone;

          if (deleted) {
            expect(gone).toMatchObject({
              id: "card",
              point: { x, y: 0 },
              place: { order: Uint8Array.of(order) },
            });
          } else {
            expect(gone).toBeUndefined();
          }

          if (change.kind.case === "create" && change.kind.value.fields.length === 0) {
            if (deleted) {
              expect(gone?.fields).toEqual([]);
            }
          } else {
            const list = read({ runs: runs.list(), objects: new Map(), list: [] });
            const run = list.find(({ number }) => number === 2);

            expect(run?.state).toMatchObject({
              kept: [
                {
                  node: "card",
                  why: "removed",
                  gone: deleted ? { title: "Cups", x: x / 64 } : undefined,
                },
              ],
            });
          }
        }
      }

      const others = [create("other")];

      if (change.kind.case !== "create") {
        others.push(card);
      }

      save(edit("A1/a", "ann", others));
      save(asks("P1/p", "bot for ann", startRun()));
      save(seenUpTo(2, edit("P2/p", "bot 2/ann", [change])));

      if (restore) {
        save(asks("D1/d", "cat for ben", startRun()));
        save(seenUpTo(4, edit("D2/d", "cat 4/ben", [remove("card"), remove("other")])));
      } else {
        save(edit("B1/b", "ben", [remove("card"), remove("other")]));
      }

      const deletion = log.length;

      save(asks("A2/a", "ann", undoRun(2)));
      check(true);
      expect(ledger.goneAt(deletion).map(({ id }) => id)).toEqual(["card"]);

      if (restore) {
        save(asks("B1/b", "ben", undoRun(4)));
        check(false);
        save(edit("B2/b", "ben", [remove("other")]));
        expect(ledger.goneAt(log.length)).toEqual([]);
      }
    }
  },
);

test("readers of one ledger each see the runs of their own position", () => {
  const seen = { undone: 0, kept: 0, gone: 0, late: 0 };

  for (let seed = 1; seed <= 60; seed += 1) {
    const dice = newDice(seed);
    const log = writeLog(dice, 150);
    const alone = newReader(log);
    const truth = [structuredClone(alone.runs.list())];

    while (alone.at() < log.length) {
      const before = alone.runs.list();

      alone.read();
      truth.push(structuredClone(alone.runs.list()));

      if (JSON.stringify(truth.at(-1)) === JSON.stringify(truth.at(-2))) {
        expect(alone.runs.list(), "the same value while no run changes").toBe(before);
      }
    }

    const ledger = newLedger();
    const readers = Array.from({ length: 4 }, () => newReader(log, ledger));

    while (readers.some((each) => each.at() < log.length)) {
      const at = dice(readers.length);

      if (dice(100) === 0) {
        readers[at] = newReader(log, ledger);
        seen.late += 1;
      }

      for (let more = dice(12); more > 0; more -= 1) {
        readers[at]?.read();
      }

      for (const each of readers) {
        expect(each.runs.list(), `seed ${seed}, position ${each.at()}`).toEqual(truth[each.at()]);
      }
    }

    const [first, ...others] = readers.map(({ runs }) => runs.list());

    for (const list of others) {
      expect(list.every((run, index) => run === first?.[index])).toBe(true);
    }

    for (const { state } of first ?? []) {
      if (state.case === "undone") {
        seen.undone += 1;
        seen.kept += state.kept.filter(({ why }) => why === "changed").length;
        seen.gone += state.kept.filter(({ gone }) => gone !== undefined).length;
      }
    }
  }

  expect(Math.min(...Object.values(seen)), JSON.stringify(seen)).toBeGreaterThan(50);
});

test("an entry that no reader can read fails for each of them, and only from there on", () => {
  const good = started("P1/p", "robot 1/ann");
  const bad = undone("B1/b", "ben", 1, line("card", {}, { x: "ann" }));
  const ledger = newLedger();
  const [one, two] = [newReader([good, bad], ledger), newReader([good, bad], ledger)];

  one.read();
  expect(one.read).toThrow("no run wrote it");
  two.read();
  expect(two.runs.list()).toHaveLength(1);
  expect(two.read).toThrow("no run wrote it");
});
