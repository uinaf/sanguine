import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";

import { number, object, parse, record, string } from "valibot";

import { runMain } from "../../tools/exit.ts";
import { findGaps } from "./src/cases.ts";
import { verifyReports } from "./src/verify.ts";
import { exitCodes } from "./src/verdict.ts";

const Played = object({
  ...{ stories: number(), from: number(), found: number() },
  counts: record(string(), number()),
});

type Run = {
  readonly servers: number;
  readonly stories: number;
  readonly minutes?: number;
  readonly from?: number;
  readonly verify?: boolean;
};

const parts = 4;

const runs: ReadonlyArray<Run> = [
  { servers: 1, stories: 24_000, minutes: 14 },
  { servers: 2, stories: 12_000, minutes: 11 },
];

const verifyRun: Run = { servers: 1, stories: 1500, from: 1, verify: true };

const today = Math.floor(Date.now() / 86_400_000);

async function playPart(
  { servers, stories, minutes, from, verify }: Run,
  part: number,
  file: string,
) {
  const each = stories / parts;

  const child = spawn(
    process.execPath,
    [
      ...[join(import.meta.dirname, "main.ts"), "--all", "--partial", "--counts-to", file],
      ...["--servers", `${servers}`, "--from", `${(from ?? today * stories) + part * each}`],
      ...["--stories", `${each}`],
      ...(minutes === undefined ? [] : ["--minutes", `${minutes}`, "--least", `${each / 4}`]),
      ...(verify === true && part > 0 ? ["--no-fixed"] : []),
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );

  const ended = new Promise<number>((resolve) => {
    child.on("error", () => {
      resolve(exitCodes["could not run"]);
    });
    child.on("close", (code) => {
      resolve(code ?? exitCodes.crashed);
    });
  });

  const said = await text(child.stdout);
  const code = await ended;

  console.log(said.trim());

  const played = await readFile(file, "utf8").then(
    (saved) => parse(Played, JSON.parse(saved)),
    () => undefined,
  );

  return { code, played };
}

async function playAll(run: Run, folder: string): Promise<number> {
  const all = await Promise.all(
    Array.from({ length: parts }, (_, part) =>
      playPart(run, part, join(folder, `${run.servers}-${part}.json`)),
    ),
  );

  const played = all.flatMap((part) => (part.played === undefined ? [] : [part.played]));
  const stories = played.reduce((sum, each) => sum + each.stories, 0);
  const found = played.reduce((sum, each) => sum + each.found, 0);
  const counts = new Map<string, number>();

  for (const each of played) {
    for (const [name, count] of Object.entries(each.counts)) {
      counts.set(name, (counts.get(name) ?? 0) + count);
    }
  }

  const codes = all.map(({ code }) => code);

  if (run.verify === true) {
    const each = run.stories / parts;

    const expected = Array.from({ length: parts }, (_, part) => ({
      from: (run.from ?? today * run.stories) + part * each,
      stories: each,
    }));

    const problems = verifyReports(expected, all);
    const gaps = problems.length === 0 && run.servers === 1 ? findGaps(counts, stories) : [];

    for (const problem of problems) {
      console.log(problem);
    }

    for (const gap of gaps) {
      console.log(gap);
    }

    console.log(
      `\n${stories} stories from seed ${run.from}, with trouble: ${found}. The parts ended with ${codes.join(", ")}\n`,
    );

    const max = Math.max(...codes);
    const rejected = problems.length > 0 || gaps.length > 0;

    return rejected && max === exitCodes.kept ? exitCodes.incomplete : max;
  }

  const isWhole = codes.every((code) => code === exitCodes.kept);
  const gaps = isWhole && run.servers === 1 ? findGaps(counts, stories) : [];

  for (const gap of gaps) {
    console.log(gap);
  }

  console.log(
    `\nToday with ${run.servers} server(s): ${stories} of ${run.stories} stories from seed ${today * run.stories}, with trouble: ${found}. The parts ended with ${codes.join(", ")}\n`,
  );

  return gaps.length > 0 ? exitCodes.incomplete : Math.max(...codes);
}

await runMain(async () => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-daily-"));
  const codes: Array<number> = [];
  const verify = process.argv.includes("--verify");

  try {
    for (const run of verify ? [verifyRun] : runs) {
      codes.push(await playAll(run, folder));
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }

  return Math.max(...codes);
});
