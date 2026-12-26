import { spawnSync } from "node:child_process";
import { rmSync } from "node:fs";
import { mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

import { exit, runMain } from "../../tools/exit.ts";
import { type Break, type Reading, readBreak, readFolder } from "./break.ts";
import { makeBase, requireUntouched } from "./copy.ts";
import { chooseJobs } from "./jobs.ts";
import { checkNames, describePromises, findBare, readContract } from "./list.ts";
import { findOdd, readSections, writePage } from "./page.ts";
import { buildGood, runGood, tryBreak } from "./plant.ts";
import { stopEverything } from "./run.ts";
import { exitCode, type Verdict } from "./verdict.ts";

const source = join(import.meta.dirname, "../..");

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
    ...findBare(breaks.flatMap((each) => (each.tag === "read" ? [each.planted] : []))),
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

async function renewPage(breaks: Array<Break>): Promise<number> {
  const rules = await readFile(join(source, "docs/rules.md"), "utf8");
  const odd = findOdd(breaks, readSections(rules));

  if (odd.length > 0) {
    console.log(odd.join("\n"));

    return exit.failed;
  }

  await writeFile(
    join(source, "docs/promises.md"),
    writePage(
      breaks.filter(({ expect }) => expect === undefined),
      rules,
    ),
  );

  return exit.ok;
}

await runMain(async () => {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      list: { type: "boolean", default: false },
      page: { type: "boolean", default: false },
      jobs: { type: "string" },
    },
  });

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

  if (values.page) {
    return unreadable.length > 0 ? exit.couldNotRun : renewPage(breaks);
  }

  const jobs = chooseJobs(values.jobs, availableParallelism(), process.getuid?.() === 0);
  const folder = await realpath(await mkdtemp(join(tmpdir(), "sanguine-guard-")));

  process.once("exit", () => {
    stopEverything();
    spawnSync("chmod", ["-R", "u+w", folder]);
    rmSync(folder, { recursive: true, force: true });
  });

  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.once(signal, () => process.exit(exit.couldNotRun));
  }

  const seen = await tryAll(breaks, folder, jobs);

  console.log(
    `${seen.filter((tag) => tag === "caught").length} of ${seen.length + unreadable.length} breaks and controls gave the right result`,
  );

  return exitCode([...seen, ...unreadable.map(() => "could not run" as const)]);
});
