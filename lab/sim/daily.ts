import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";

import { boolean, number, object, parse, record, string } from "valibot";

import { runMain } from "../../tools/exit.ts";
import { findGaps, requiredCases } from "./src/cases.ts";
import { verifyReports } from "./src/verify.ts";
import { exitCodes } from "./src/verdict.ts";

const Played = object({
  ...{ stories: number(), from: number(), found: number() },
  counts: record(string(), number()),
  fixed: boolean(),
});

type Run = {
  readonly servers: number;
  readonly stories: number;
  readonly minutes?: number;
  readonly from?: number;
  readonly verify?: boolean;
  readonly job?: number;
};

const parts = 4;

const runs: ReadonlyArray<Run> = [
  { servers: 1, stories: 24_000, minutes: 14 },
  { servers: 2, stories: 12_000, minutes: 11 },
];

const verifyRun: Run = { servers: 1, stories: 1500, from: 1, verify: true };

const today = Math.floor(Date.now() / 86_400_000);

async function playPart(
  { servers, stories, minutes, from, verify, job }: Run,
  part: number,
  file: string,
) {
  const each = stories / parts;

  const child = spawn(
    process.execPath,
    [
      ...[join(import.meta.dirname, "main.ts"), "--all", "--partial", "--counts-to", file],
      ...["--servers", `${servers}`, "--from", `${(from ?? today * stories) + part * each}`],
      ...["--undo-every", "12"],
      ...["--stories", `${each}`],
      ...(minutes === undefined ? [] : ["--minutes", `${minutes}`, "--least", `${each / 4}`]),
      ...(verify === true && (part > 0 || (job ?? 1) > 1) ? ["--no-fixed"] : []),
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
    const gaps = problems.length === 0 ? findGaps(counts, stories, run.job !== undefined) : [];

    if (run.job !== undefined) {
      const out = join(import.meta.dirname, "dist");
      await mkdir(out, { recursive: true });
      const coverage = { required: requiredCases(verifyRun.stories), played, codes, gaps };
      await writeFile(join(out, `${run.job}.json`), JSON.stringify(coverage));
    }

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

function verification(): Run {
  const args = process.argv.slice(3);

  if (args.length === 0) {
    return verifyRun;
  }

  const job = ["1/3", "2/3", "3/3"].indexOf(args[1] ?? "") + 1;

  if (args.length !== 2 || args[0] !== "--part" || !job) {
    throw Error("expected --verify --part 1/3, 2/3 or 3/3");
  }

  const stories = verifyRun.stories / 3;

  return { ...verifyRun, job, stories, from: 1 + (job - 1) * stories };
}

await runMain(async () => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-daily-"));
  const codes: Array<number> = [];
  const verify = process.argv.includes("--verify");

  try {
    for (const run of verify ? [verification()] : runs) {
      codes.push(await playAll(run, folder));
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }

  return Math.max(...codes);
});
