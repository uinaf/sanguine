import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";

import { array, literal, number, object, safeParse, string, union } from "valibot";

import { CouldNotRun } from "../../../tools/exit.ts";
import { blind, type Why } from "./blind.ts";
import { exitCodes } from "./verdict.ts";

const Line = object({
  trouble: union([
    object({ tag: literal("broken"), promise: string(), what: string() }),
    object({ tag: string(), seen: string() }),
  ]),
});

const End = object({ digest: string(), gaps: array(string()) });

const Failure = object({ code: number() });

type Break = {
  readonly name: string;
  readonly file: string;
  readonly promise: string;
  readonly isReal: boolean;
  readonly leftOut: string | undefined;
};

/**
 * `caught`: the judge named the promise that the break names. Nothing else counts. `stopped`: a
 * loop did something forbidden or crashed, and no promise broke when the stories went on.
 * `case missing`: every promise was kept, and a case that occurs without the break did not.
 */
export type Seen = "caught" | "another promise" | "stopped" | "case missing" | "not seen";

type Tried = {
  readonly tag: Seen | "could not run";
  readonly says: string;
  readonly isSame: boolean;
};

const inStories = /^\+\+\+ b\/(?:blood|packages|proto)\//mu;

const inRealStories =
  /^\+\+\+ b\/(?:packages\/(?:journal|client\/src\/browser)\/|lab\/(?:budget|storage)\.ts$)/mu;

function findLeftOut(text: string, promise: string): string | undefined {
  if (promise === "work-is-counted") {
    return "lab/bench counts the work";
  }

  return inStories.test(text) || inRealStories.test(text)
    ? undefined
    : "no story runs the code that they change";
}

async function readBreaks(folder: string): Promise<Array<Break>> {
  const names = (await readdir(folder)).filter((name) => name.endsWith(".patch")).toSorted();

  const breaks = await Promise.all(
    names.map(async (name) => {
      const file = join(folder, name);
      const text = await readFile(file, "utf8");
      const promise = /^Promise: (?<id>\S+)$/mu.exec(text)?.groups?.["id"];

      if (promise === undefined) {
        throw new CouldNotRun(`${name} does not name its promise`);
      }

      return {
        ...{ name: basename(name, ".patch"), file, promise },
        isReal: inRealStories.test(text),
        leftOut: findLeftOut(text, promise),
      };
    }),
  );

  return breaks;
}

function run(
  args: ReadonlyArray<string>,
): Promise<{ code: number; output: string; problem: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, args, { maxBuffer: 64_000_000 }, (error, output, problem) => {
      const failure = safeParse(Failure, error);

      resolve({
        ...{ output, problem },
        code: error === null ? 0 : failure.success ? failure.output.code : exitCodes.crashed,
      });
    });
  });
}

async function play(isReal: boolean, ...more: ReadonlyArray<string>) {
  const { code, output, problem } = await run([
    join(import.meta.dirname, "../main.ts"),
    ...["--json", "--all", "--quick"],
    ...(isReal ? ["--real", "--stories", "1000"] : ["--stories", "2000"]),
    ...more,
  ]);

  const lines = output
    .split("\n")
    .flatMap((line): Array<unknown> => (line.startsWith("{") ? [JSON.parse(line)] : []));

  const troubles = lines.flatMap((line) => {
    const read = safeParse(Line, line);

    return read.success ? [read.output.trouble] : [];
  });

  const end = safeParse(End, lines.at(-1));

  return {
    ...{ code, problem: problem.trim(), troubles },
    ...(end.success ? end.output : { digest: "", gaps: [] }),
  };
}

export type Run = Awaited<ReturnType<typeof play>>;

const isCut = ({ digest }: Run): boolean => digest === "";

const brokenIn = ({ troubles }: Run) =>
  troubles.flatMap((trouble) => ("promise" in trouble ? [trouble] : []));

const stopIn = ({ troubles }: Run) => troubles.find((trouble) => "seen" in trouble);

const wholeCodes = new Set<number>([exitCodes.kept, exitCodes.broken, exitCodes.incomplete]);

const hasEnded = (look: Run): boolean =>
  !isCut(look) && wholeCodes.has(look.code) && stopIn(look) === undefined;

/** `look` is the lenient run after a stop. When it did not end, it only proves what it caught. */
export function nameSeen(promise: string, usual: Run, whole: Run, look?: Run): Tried {
  const isSame = whole.digest === usual.digest;
  const stop = stopIn(whole);
  const broken = [whole, ...(look === undefined ? [] : [look])].flatMap(brokenIn);
  const mine = broken.find((each) => each.promise === promise);

  if (mine !== undefined) {
    return { tag: "caught", says: `${mine.promise} (${mine.what})`, isSame };
  }

  const isWhole = look === undefined ? !isCut(whole) : hasEnded(look);

  if (!isWhole) {
    const cut = look ?? whole;
    const [last] = cut.troubles.flatMap((each) => ("seen" in each ? [each.seen] : [])).slice(-1);
    const why = last ?? (cut.problem || `it ended with ${cut.code}`);

    return { tag: "could not run", says: `a run did not end: ${why}`, isSame };
  }

  if (broken.length > 0) {
    const says = new Set(broken.map((each) => `${each.promise} (${each.what})`));

    return { tag: "another promise", says: [...says].join(", "), isSame };
  }

  if (stop !== undefined && "seen" in stop) {
    const tag = stop.tag === "timed out" ? "could not run" : "stopped";

    return { tag, says: `${stop.tag}: ${stop.seen}`, isSame };
  }

  const gaps = whole.gaps.filter((gap) => !usual.gaps.includes(gap));

  return gaps.length > 0
    ? { tag: "case missing", says: gaps.join(", "), isSame }
    : { tag: "not seen", says: "every promise was kept", isSame };
}

async function tryBreak(planted: Break, usual: () => Promise<Run>): Promise<Tried> {
  const plant = ["--break", planted.file];
  const few = await play(planted.isReal, ...plant, "--stories", "100");

  const early = few.troubles.find(
    (trouble) => "promise" in trouble && trouble.promise === planted.promise,
  );

  if (early !== undefined && "promise" in early) {
    return { tag: "caught", says: `${early.promise} (${early.what})`, isSame: false };
  }

  const whole = await play(planted.isReal, ...plant);
  const isMine = brokenIn(whole).some(({ promise }) => promise === planted.promise);

  const look =
    stopIn(whole) === undefined || isMine
      ? undefined
      : await play(planted.isReal, ...plant, "--lenient", "--stories", "10", "--patience", "300");

  return nameSeen(planted.promise, await usual(), whole, look);
}

type Usual = (isReal: boolean) => Promise<Run>;

async function tryEach(breaks: ReadonlyArray<Break>, usual: Usual): Promise<Map<string, Tried>> {
  const waiting = [...breaks];
  const seen = new Map<string, Tried>();

  async function work(): Promise<void> {
    for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
      const { name, isReal } = next;
      const tried = await tryBreak(next, () => usual(isReal));

      seen.set(name, tried);
      console.log(
        `${tried.tag}: ${name}${tried.isSame ? " (nothing changed)" : ""}\n  ${tried.says.split("\n")[0]}`,
      );
    }
  }

  await Promise.all(Array.from({ length: availableParallelism() }, work));

  return seen;
}

const fetchMain = "git fetch origin main:refs/remotes/origin/main";

async function findNew(root: string, since: string): Promise<ReadonlySet<string>> {
  const compare = ["diff", "--merge-base", "--no-renames", "--name-only", "--diff-filter=A", since];

  try {
    const { stdout } = await promisify(execFile)("git", [...compare, "--", "lab/guard/breaks"], {
      cwd: root,
    });

    return new Set(stdout.split("\n").map((path) => basename(path, ".patch")));
  } catch (cause) {
    const remedy =
      since === "origin/main" ? `. Run: ${fetchMain}. A shallow clone needs --unshallow too` : "";

    throw new CouldNotRun(`Git cannot compare this checkout with "${since}"${remedy}`, { cause });
  }
}

export function judgeNew(seen: ReadonlyMap<string, Pick<Tried, "tag">>): number {
  const missed = [...seen].filter(([, { tag }]) => tag !== "caught");

  console.log(`New breaks that the simulator must catch: ${seen.size}. Missed: ${missed.length}`);

  for (const [name, { tag }] of missed) {
    console.log(`${name}: ${tag}. Say why in lab/sim/src/blind.ts, or let the judge see it`);
  }

  if (missed.some(([, { tag }]) => tag === "could not run")) {
    return exitCodes["could not run"];
  }

  return missed.length > 0 ? exitCodes.incomplete : exitCodes.kept;
}

function findLie(why: Why, { isSame }: Tried): string | undefined {
  if ((why === "no input" || why === "no effect") && !isSame) {
    return "but the break changed what was sent, stored or told";
  }

  return why === "no check" && isSame ? "but the break changed nothing in any story" : undefined;
}

/** Plays the new breaks that `blind` does not list. The daily run plays all, and proves the list. */
export async function tryNewBreaks(root: string, since: string): Promise<number> {
  const names = await findNew(root, since);

  const fresh = (await readBreaks(join(root, "lab/guard/breaks"))).filter(
    ({ name, leftOut }) => names.has(name) && leftOut === undefined && !Object.hasOwn(blind, name),
  );

  const runs = new Map<boolean, Promise<Run>>();

  const seen = await tryEach(fresh, (isReal) => {
    const usual = runs.get(isReal) ?? play(isReal);

    runs.set(isReal, usual);

    return usual;
  });

  return judgeNew(seen);
}

/** The rows of `blind` that no run can prove: the simulator does not play a break of that name. */
export async function findStrangers(root: string): Promise<ReadonlyArray<string>> {
  const known = await readBreaks(join(root, "lab/guard/breaks"));

  const played = new Set(
    known.filter(({ leftOut }) => leftOut === undefined).map(({ name }) => name),
  );

  return Object.keys(blind).filter((name) => !played.has(name));
}

/** Says for each deliberate break of the repository whether the judge catches it. */
export async function tryBreaks(
  root: string,
  { part, parts }: { readonly part: number; readonly parts: number },
): Promise<number> {
  const known = await readBreaks(join(root, "lab/guard/breaks"));
  const all = known.filter(({ leftOut }) => leftOut === undefined);
  const waiting = all.filter((_, index) => index % parts === part);

  if (waiting.length === 0) {
    throw new CouldNotRun(`part ${part}/${parts} has no break to play`);
  }

  for (const [why, list] of Map.groupBy(known, ({ leftOut }) => leftOut)) {
    if (why !== undefined) {
      console.log(
        `Left out: ${list.length}, because ${why}: ${list.map(({ name }) => name).join(", ")}`,
      );
    }
  }

  const reasons = new Map(Object.entries(blind));
  const strangers = await findStrangers(root);
  const [fakes, real] = await Promise.all([play(false), play(true)]);

  if (fakes.troubles.length + real.troubles.length > 0 || [fakes, real].some(isCut)) {
    console.log("a story fails without a break. Run: node lab/sim/main.ts");

    return exitCodes["could not run"];
  }

  const seen = await tryEach(waiting, async (isReal) => (isReal ? real : fakes));

  const wrong = [
    ...[...seen].flatMap(([name, tried]) => {
      const reason = reasons.get(name);
      const listed = reason?.[0] ?? "caught";
      const why = reason?.length === 3 ? reason[1] : undefined;

      if (tried.tag === "could not run") {
        return [`could not run: ${name}: ${tried.says}`];
      }

      if (tried.tag !== listed) {
        return [`${name}: ${tried.tag}. lab/sim/src/blind.ts says: ${listed}`];
      }

      const lie = why === undefined ? undefined : findLie(why, tried);

      return lie === undefined ? [] : [`${name}: lab/sim/src/blind.ts says "${why}", ${lie}`];
    }),
    ...strangers.map(
      (name) => `lab/sim/src/blind.ts names a break that the simulator does not play: ${name}`,
    ),
  ];

  const tags = Map.groupBy(seen.values(), ({ tag }) => tag);

  console.log(
    `\nBreaks: ${seen.size}. ${[...tags].map(([tag, list]) => `${tag}: ${list.length}`).join(". ")}`,
  );

  for (const each of wrong) {
    console.log(each);
  }

  if ([...seen.values()].some(({ tag }) => tag === "could not run")) {
    return exitCodes["could not run"];
  }

  return wrong.length > 0 ? exitCodes.incomplete : exitCodes.kept;
}
