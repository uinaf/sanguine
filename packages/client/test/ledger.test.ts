import type { Entry } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import {
  created,
  deleted,
  ended,
  entry,
  fieldSet,
  goneLine,
  line,
  type NamedLine,
  object,
  started,
  undone,
} from "../../core/test/words.ts";
import { newLedger } from "../src/ledger.ts";
import { newRuns } from "../src/runs.ts";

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
        const lines: Array<NamedLine> = [...cards].flatMap(([id, { content, writer, isByRun }]) =>
          isByRun && dice(2) === 0
            ? [dice(2) === 0 ? line(id, {}, { x: writer }) : line(id, { x: [content, 0, "ann"] })]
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
