import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { mkdtemp, readdir, realpath } from "node:fs/promises";
import { availableParallelism, tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";

import { CouldNotRun, exit, runMain } from "../../tools/exit.ts";
import { type Break, type Reading, readBreak, readFolder } from "./break.ts";
import { makeBase, requireUntouched } from "./copy.ts";
import { fitAgain } from "./fit.ts";
import { chooseJobs } from "./jobs.ts";
import {
  checkNames,
  countNotBuilt,
  describePromises,
  findBare,
  findBuilt,
  findTwins,
  readContract,
  takePart,
} from "./list.ts";
import { buildGood, runGood, tryBreak } from "./plant.ts";
import { promises } from "./promises.ts";
import { stopEverything } from "./run.ts";
import { exitCode, type Verdict } from "./verdict.ts";

const source = join(import.meta.dirname, "../..");

function parsePart(text: string): { part: number; parts: number } {
  const [part, parts] = /^\d+\/\d+$/u.test(text) ? text.split("/").map(Number) : [];

  if (part === undefined || parts === undefined || part >= parts) {
    throw new CouldNotRun(`--part needs an index from 0 and a total, like 0/3. Got "${text}"`);
  }

  return { part, parts };
}

async function readAll(files: Array<string>): Promise<Array<Reading>> {
  const contract = await readContract(source);

  if (files.length > 0) {
    return (await Promise.all(files.map(readBreak))).map((each) => checkNames(each, contract));
  }

  const [samples, breaks] = await Promise.all(
    ["controls", "breaks"].map((name) => readFolder(join(import.meta.dirname, name))),
  );

  if (samples === undefined || breaks === undefined) {
    throw new Error("the guard reads two folders");
  }

  return [
    ...[...breaks, ...samples].map((each) => checkNames(each, contract)),
    ...findBuilt(
      breaks,
      promises.flatMap(({ planned }) => planned.map(({ name }) => name)),
    ),
    ...findBare(
      breaks.flatMap((each) => (each.tag === "read" ? [each.planted] : [])),
      promises,
    ),
    ...findTwins(breaks),
  ];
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
    console.log(`control ${name}: ${expect} (${verdict.why.split("\n")[0]?.slice(0, 120)})`);

    return "caught";
  }

  console.log(`CONTROL ${name}: expected "${expect}", got "${verdict.tag}"\n    ${why}`);

  return "could not run";
}

async function tryAll(
  breaks: Array<Break>,
  folder: string,
  jobs: number,
): Promise<Array<Verdict["tag"]>> {
  const base = await makeBase(source, folder);

  await buildGood(base);

  const good = runGood(base);
  const waiting = breaks.values();
  const seen: Array<Verdict["tag"]> = [];

  const work = async (): Promise<void> => {
    for (const planted of waiting) {
      seen.push(settle(planted, await tryBreak(base, good, planted)));
    }
  };

  await Promise.all(Array.from({ length: jobs }, work));
  await requireUntouched(base);

  return seen;
}

async function moveAll(given: Array<string>): Promise<number> {
  const folder = join(import.meta.dirname, "breaks");
  const all = (await readdir(folder)).map((name) => join(folder, name));
  const files = given.length > 0 ? given.map((file) => resolve(file)) : all;
  const seen = await fitAgain(source, files);
  const moved = seen.flatMap(({ tag, file }) => (tag === "moved" ? [relative(source, file)] : []));
  const asked = seen.filter(({ tag }) => tag === "ask");

  for (const each of seen) {
    if (each.tag === "ask") {
      console.log(`A PERSON DECIDES  ${relative(source, each.file)}: ${each.why}`);
    }
  }

  console.log(
    `${seen.length - moved.length - asked.length} fit, ${moved.length} moved, ${asked.length} need a person`,
  );

  if (moved.length > 0) {
    console.log(`A moved break proves nothing until it ran again:\npnpm guard ${moved.join(" ")}`);
  }

  return asked.length > 0 ? exit.failed : exit.ok;
}

await runMain(async () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      list: { type: "boolean", default: false },
      move: { type: "boolean", default: false },
      part: { type: "string", default: "0/1" },
      jobs: { type: "string" },
    },
  });

  if (values.move) {
    return moveAll(positionals);
  }

  const jobs = chooseJobs(values.jobs, availableParallelism(), process.getuid?.() === 0);

  const { part, parts } = parsePart(values.part);
  const readings = await readAll(positionals);
  const breaks = readings.flatMap((each) => (each.tag === "read" ? [each.planted] : []));
  const unreadable = readings.filter((each) => each.tag === "unreadable");

  for (const { name, why } of unreadable) {
    console.log(`COULD NOT RUN  ${name}: ${why}`);
  }

  if (values.list) {
    console.log(describePromises(breaks, await readContract(source)));

    return unreadable.length > 0 ? exit.couldNotRun : exit.ok;
  }

  const folder = await realpath(await mkdtemp(join(tmpdir(), "sanguine-guard-")));

  process.once("exit", () => {
    stopEverything();
    spawnSync("chmod", ["-R", "u+w", folder]);
    rmSync(folder, { recursive: true, force: true });
  });

  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.once(signal, () => process.exit(exit.couldNotRun));
  }

  const seen = await tryAll(takePart(breaks, part, parts), folder, jobs);

  console.log(
    `${seen.filter((tag) => tag === "caught").length} of ${seen.length + unreadable.length} breaks and controls gave the right result`,
  );

  if (positionals.length === 0) {
    console.log(
      `${countNotBuilt(breaks)} of ${promises.length} promises still miss a break. See them with: pnpm guard --list`,
    );
  }

  return exitCode([...seen, ...unreadable.map(() => "could not run" as const)]);
});
