import { rmSync } from "node:fs";
import { mkdtemp, realpath } from "node:fs/promises";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { CouldNotRun, exit, runMain } from "../../tools/exit.ts";
import { type Break, type Reading, readBreak, readFolder } from "./break.ts";
import { runChecks } from "./check.ts";
import {
  buildGood,
  type Desk,
  listTouched,
  requireGoodTypes,
  setUpDesk,
  shareBuilds,
  tryBreak,
} from "./desk.ts";
import { checkNames, countNotBuilt, describePromises, readContract } from "./list.ts";
import { promises } from "./promises.ts";
import { stopEverything } from "./run.ts";
import { exitCode, type Outcome, type Verdict } from "./verdict.ts";

const source = join(import.meta.dirname, "../..");
const goodLimitMs = 300_000;

function parsePart(text: string): (index: number) => boolean {
  const [part, parts] = text.split("/").map(Number);

  if (part === undefined || parts === undefined || !(part >= 1 && part <= parts)) {
    throw new CouldNotRun(`--part needs a part and a number of parts, like 1/2. Got "${text}"`);
  }

  return (index) => index % parts === part - 1;
}

async function readAll(files: Array<string>): Promise<Array<Reading>> {
  const contract = await readContract(source);

  const readings =
    files.length > 0
      ? (await Promise.all(files.map(readBreak))).map((reading) =>
          reading.tag === "read"
            ? { ...reading, planted: { ...reading.planted, expect: undefined } }
            : reading,
        )
      : [
          ...(await readFolder(join(import.meta.dirname, "controls"))),
          ...(await readFolder(join(import.meta.dirname, "breaks"))),
        ];

  return readings.map((reading) => checkNames(reading, contract));
}

function requireGood(outcomes: Map<string, Outcome>): void {
  for (const [test, outcome] of outcomes) {
    if (outcome.tag === "failed" || outcome.tag === "too slow") {
      throw new CouldNotRun(
        `"${test}" must pass on the unbroken code first: ${outcome.tag === "failed" ? outcome.message : outcome.why}`,
      );
    }
  }
}

function settle({ name, what, expect }: Break, verdict: Verdict): Verdict["tag"] {
  const why = verdict.why.replaceAll("\n", "\n    ");

  if (expect === undefined) {
    console.log(
      verdict.tag === "caught"
        ? `caught  ${name}: ${what}`
        : `${verdict.tag.toUpperCase()}  ${name}: ${what}\n    ${why}`,
    );

    return verdict.tag;
  }

  if (verdict.tag === expect) {
    console.log(`control ${name}: ${expect}`);

    return "caught";
  }

  console.log(`CONTROL ${name}: expected "${expect}", got "${verdict.tag}"\n    ${why}`);

  return "could not run";
}

async function tryAll(breaks: Array<Break>, folder: string, jobs: number) {
  const good = await setUpDesk(source, join(folder, "good"));

  const desks = await Promise.all(
    Array.from({ length: Math.min(jobs, breaks.length) }, (_, index) =>
      setUpDesk(source, join(folder, `desk-${index}`)),
    ),
  );

  const [first] = desks;

  if (first === undefined) {
    return [];
  }

  await buildGood(good, first);
  await shareBuilds(good, desks);
  await requireGoodTypes(
    good,
    (await Promise.all(breaks.map(({ file }) => listTouched(file)))).flat(),
  );

  const outcomes = await runChecks(
    good.root,
    [...new Set(breaks.map(({ test }) => test))],
    goodLimitMs,
  );

  requireGood(outcomes);
  console.log(`The unbroken code passes the ${outcomes.size} checks that must catch a break`);

  const waiting = breaks.values();

  const work = async (desk: Desk): Promise<Array<Verdict["tag"]>> => {
    const seen: Array<Verdict["tag"]> = [];

    for (const planted of waiting) {
      const before = outcomes.get(planted.test);

      seen.push(
        settle(
          planted,
          before?.tag === "could not run" ? before : await tryBreak(desk, good, planted),
        ),
      );
    }

    return seen;
  };

  return (await Promise.all(desks.map(work))).flat();
}

await runMain(async () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      list: { type: "boolean", default: false },
      part: { type: "string", default: "1/1" },
      jobs: { type: "string", default: String(Math.ceil(availableParallelism() / 2)) },
    },
  });

  const jobs = Number(values.jobs);

  if (!Number.isInteger(jobs) || jobs < 1) {
    throw new CouldNotRun(`--jobs needs a whole number from 1. Got "${values.jobs}"`);
  }

  const isMine = parsePart(values.part);
  const readings = await readAll(positionals);
  const breaks = readings.flatMap((each) => (each.tag === "read" ? [each.planted] : []));
  const unreadable = readings.filter((each) => each.tag === "unreadable");

  for (const { name, why } of unreadable) {
    console.log(`COULD NOT RUN  ${name}: ${why}`);
  }

  const real = breaks.filter((each) => each.expect === undefined);

  if (values.list) {
    console.log(describePromises(real, await readContract(source)));

    return unreadable.length > 0 ? exit.couldNotRun : exit.ok;
  }

  const folder = await realpath(await mkdtemp(join(tmpdir(), "sanguine-guard-")));

  process.once("exit", () => {
    stopEverything();
    rmSync(folder, { recursive: true, force: true });
  });

  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.once(signal, () => process.exit(exit.couldNotRun));
  }

  const seen = await tryAll(
    breaks.filter((_, index) => isMine(index)),
    folder,
    jobs,
  );

  const code = exitCode([...seen, ...unreadable.map(() => "could not run" as const)]);

  console.log(
    `${seen.filter((tag) => tag === "caught").length} of ${seen.length + unreadable.length} breaks and controls gave the right result`,
  );

  if (positionals.length === 0) {
    console.log(
      `${countNotBuilt(real)} of ${promises.length} promises still miss a break. See them with: pnpm guard --list`,
    );
  }

  return code;
});
