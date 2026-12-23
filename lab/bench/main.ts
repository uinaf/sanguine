import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { parse } from "valibot";

import { CouldNotRun, exit, runMain } from "../../tools/exit.ts";
import { accept, Budget, type Change, compareCounts, compareWithBudget } from "./budget.ts";
import type { Difference } from "./canvas.ts";
import { type Counted, countAll, type Measured } from "./counts.ts";
import { workloads } from "./workloads.ts";

const file = join(import.meta.dirname, "budget.json");
const shortestReason = 15;
const promise = "work-is-counted";

const usage = `use one of these:
  node lab/bench/main.ts                    compare every workload with the budget
  node lab/bench/main.ts check NAME...      compare some workloads: ${workloads.map(({ name }) => name).join(", ")}
  node lab/bench/main.ts accept "REASON"    take the new numbers into the budget
  node lab/bench/main.ts repeat TIMES       show that every run gives the same numbers`;

const say = (value: number | undefined): string => (value === undefined ? "nothing" : `${value}`);

function show(changes: ReadonlyArray<Change>): void {
  for (const { step, count, old, new: now } of changes) {
    console.log(`${step}: ${count}: old ${say(old)}, new ${say(now)}`);
  }
}

/** The guard reads this file. The numbers on the screen are for people. */
async function report(difference: Difference | undefined): Promise<void> {
  const target = process.env["GUARD_REPORT"];

  if (target !== undefined) {
    await writeFile(
      target,
      JSON.stringify(
        difference === undefined
          ? { passed: true, promise }
          : { passed: false, promise, ...difference },
      ),
    );
  }
}

const readBudget = async (): Promise<Budget> =>
  parse(Budget, JSON.parse(await readFile(file, "utf8")));

async function sayWrong({ where, difference }: Extract<Counted, { tag: "wrong" }>): Promise<number> {
  console.log(`${where}: the canvas is wrong, so there are no numbers`);
  console.log(`expected ${difference.expected}\ngot      ${difference.got}`);
  await report({ expected: difference.expected, got: difference.got });

  return exit.failed;
}

async function check(names: ReadonlyArray<string>): Promise<number> {
  const wanted = names.length === 0 ? workloads : workloads.filter(({ name }) => names.includes(name));

  if (wanted.length === 0 || names.some((name) => !wanted.some((each) => each.name === name))) {
    throw new CouldNotRun(usage);
  }

  const budget = await readBudget();

  const mine =
    names.length === 0
      ? budget
      : Object.fromEntries(Object.entries(budget).filter(([name]) => names.includes(name)));

  const counted = await countAll(wanted);

  if (counted.tag === "wrong") {
    return sayWrong(counted);
  }

  const changes = compareWithBudget(mine, counted.measured);
  const [first] = changes;

  if (first === undefined) {
    console.log(`Every count is as in the budget: ${wanted.map(({ name }) => name).join(", ")}`);
    await report(undefined);

    return exit.ok;
  }

  show(changes);
  console.log(
    'A count changed. If that is right, run: node lab/bench/main.ts accept "why the change is right"',
  );
  await report({
    expected: `${first.step}: ${first.count} ${say(first.old)}`,
    got: `${first.step}: ${first.count} ${say(first.new)}`,
  });

  return exit.failed;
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

async function takeNew(why: string): Promise<number> {
  if (why.length < shortestReason) {
    throw new CouldNotRun(`the reason must have ${shortestReason} letters or more.\n${usage}`);
  }

  const now = await requireSame(2);
  const old = await readBudget();
  const changes = compareWithBudget(old, now);

  show(changes);
  await writeFile(file, `${JSON.stringify(accept(old, now, why), undefined, 2)}\n`);
  console.log(
    changes.length === 0 ? "Nothing changed" : `The budget has ${changes.length} new numbers`,
  );

  return exit.ok;
}

await runMain(async () => {
  const [command = "check", ...rest] = process.argv.slice(2);

  switch (command) {
    case "check":
      return check(rest);
    case "accept":
      return takeNew(rest.join(" ").trim());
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
