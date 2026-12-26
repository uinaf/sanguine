import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { parse } from "valibot";

import { readBuilt } from "../../tools/built.ts";
import { CouldNotRun, exit, runMain } from "../../tools/exit.ts";
import useRunFolder from "../../tools/run-folder.ts";
import { tools } from "../../tools/toolchain.ts";
import { reportResult } from "../guard/result.ts";
import {
  accept,
  Budget,
  type Change,
  compareCounts,
  compareWithBudget,
  findGone,
  remove,
} from "./budget.ts";
import type { Difference } from "./canvas.ts";
import { type Counted, countAll, type Measured } from "./counts.ts";
import { findTooLarge, saySizes, sizesOf } from "./size.ts";
import { workloads } from "./workloads.ts";

const file = join(import.meta.dirname, "budget.json");
const shortestReason = 15;
const promise = "work-is-counted";
const sizePromise = "the-core-stays-small";

const usage = `use one of these:
  node lab/bench/main.ts                    compare every workload with the budget
  node lab/bench/main.ts size               compare the bytes of core.wasm with their limit
  node lab/bench/main.ts check NAME...      compare some workloads: ${workloads.map(({ name }) => name).join(", ")}
  node lab/bench/main.ts accept "REASON"    take the new numbers into the budget
  node lab/bench/main.ts remove "STEP" "REASON"
                                            take out a step, or "STEP: COUNT", that is gone
  node lab/bench/main.ts repeat TIMES       show that every run gives the same numbers`;

const advice = `Counted with Node ${process.versions.node}, SQLite ${process.versions["sqlite"]} and Blood ${tools.blood.version}. Another version can change a count.
1. See that the numbers stay the same:  node lab/bench/main.ts repeat 3
2. If the change is right, take them:   node lab/bench/main.ts accept "why the change is right"`;

const say = (value: number | undefined): string => (value === undefined ? "nothing" : `${value}`);

function show(changes: ReadonlyArray<Change>): void {
  for (const { step, count, old, new: now } of changes) {
    console.log(`${step}: ${count}: old ${say(old)}, new ${say(now)}`);
  }
}

const report = (difference?: Difference): Promise<number> =>
  reportResult(
    difference === undefined
      ? { passed: true, promise }
      : { passed: false, promise, ...difference },
  );

const readBudget = async (): Promise<Budget> =>
  parse(Budget, JSON.parse(await readFile(file, "utf8")));

async function sayWrong({
  where,
  difference,
}: Extract<Counted, { tag: "wrong" }>): Promise<number> {
  console.log(`${where}: the canvas is wrong, so there are no numbers`);
  console.log(`expected ${difference.expected}\ngot      ${difference.got}`);

  return report(difference);
}

async function findSize(): Promise<Difference | undefined> {
  const { mostBytesOfTheCore: most } = await readBudget();
  const now = sizesOf(await readBuilt("core"));

  console.log(saySizes(most, now));

  return findTooLarge(most, now);
}

const reportSize = (difference?: Difference): Promise<number> =>
  reportResult(
    difference === undefined
      ? { passed: true, promise: sizePromise }
      : { passed: false, promise: sizePromise, ...difference },
  );

async function check(names: ReadonlyArray<string>): Promise<number> {
  const wanted =
    names.length === 0 ? workloads : workloads.filter(({ name }) => names.includes(name));

  if (wanted.length === 0 || names.some((name) => !wanted.some((each) => each.name === name))) {
    throw new CouldNotRun(usage);
  }

  const tooLarge = names.length === 0 ? await findSize() : undefined;

  if (tooLarge !== undefined) {
    return reportSize(tooLarge);
  }

  const budget = await readBudget();

  const mine =
    names.length === 0
      ? budget
      : {
          ...budget,
          workloads: Object.fromEntries(
            Object.entries(budget.workloads).filter(([name]) => names.includes(name)),
          ),
        };

  const counted = await countAll(wanted);

  if (counted.tag === "wrong") {
    return sayWrong(counted);
  }

  const changes = compareWithBudget(mine, counted.measured);
  const [first] = changes;

  if (first === undefined) {
    console.log(`Every count is as in the budget: ${wanted.map(({ name }) => name).join(", ")}`);

    return report();
  }

  show(changes);
  console.log(advice);

  return report({
    expected: `${first.step}: ${first.count} ${say(first.old)}`,
    got: `${first.step}: ${first.count} ${say(first.new)}`,
  });
}

async function requireRight(): Promise<Measured> {
  const counted = await countAll(workloads);

  if (counted.tag === "wrong") {
    await sayWrong(counted);
    throw new CouldNotRun("a wrong canvas gives no numbers");
  }

  return counted.measured;
}

async function requireSame(times: number): Promise<Measured> {
  const first = await requireRight();

  for (let run = 2; run <= times; run += 1) {
    const changes = compareCounts(first, await requireRight());

    if (changes.length > 0) {
      show(changes);
      throw new CouldNotRun(`run ${run} counted something else than run 1. Find the race`);
    }

    console.log(`Run ${run} of ${times} gives the same counts`);
  }

  return first;
}

function requireReason(why: string): void {
  if (why.length < shortestReason) {
    throw new CouldNotRun(`the reason must have ${shortestReason} letters or more.\n${usage}`);
  }
}

const writeBudget = (budget: Budget): Promise<void> =>
  writeFile(file, `${JSON.stringify(budget, undefined, 2)}\n`);

async function takeNew(why: string): Promise<number> {
  requireReason(why);

  const now = await requireSame(2);
  const old = await readBudget();
  const gone = findGone(old, now);

  if (gone.length > 0) {
    throw new CouldNotRun(
      `nobody counted this any more:\n  ${gone.join("\n  ")}\nIf that is right, first take each one out: node lab/bench/main.ts remove "STEP" "why it is gone"`,
    );
  }

  const changes = compareWithBudget(old, now);

  show(changes);
  await writeBudget(accept(old, now, why));
  console.log(
    changes.length === 0
      ? "Nothing changed"
      : `The budget has ${changes.length} new numbers. Read the whole diff, because every workload was counted`,
  );

  return exit.ok;
}

async function takeOut(name: string, why: string): Promise<number> {
  requireReason(why);

  const old = await readBudget();
  const gone = findGone(old, await requireRight());

  if (!gone.includes(name)) {
    throw new CouldNotRun(
      `"${name}" cannot go, because the bench still counts it or the budget never had it. Gone are: ${gone.join("; ") || "none"}`,
    );
  }

  await writeBudget(remove(old, name, why));
  console.log(`Took out: ${name}`);

  return exit.ok;
}

await runMain(async () => {
  useRunFolder();

  const [command = "check", ...rest] = process.argv.slice(2);

  switch (command) {
    case "check":
      return check(rest);
    case "size":
      return reportSize(await findSize());
    case "accept":
      return takeNew(rest.join(" ").trim());
    case "remove":
      return takeOut(rest[0] ?? "", rest.slice(1).join(" ").trim());
    case "repeat": {
      const times = Number(rest[0]);

      if (!Number.isSafeInteger(times) || times < 2) {
        throw new CouldNotRun(usage);
      }

      await requireSame(times);

      return exit.ok;
    }

    default:
      throw new CouldNotRun(usage);
  }
});
