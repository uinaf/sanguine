import { execFile } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { basename, join } from "node:path";

import { literal, number, object, safeParse, string, union } from "valibot";

import { CouldNotRun } from "../../../tools/exit.ts";
import { blind } from "./blind.ts";
import { exitCodes } from "./verdict.ts";

const Line = object({
  trouble: union([
    object({ tag: literal("broken"), promise: string(), what: string() }),
    object({ tag: string(), seen: string() }),
  ]),
});

const Failure = object({ code: number() });

type Break = {
  readonly name: string;
  readonly file: string;
  readonly promise: string;
  readonly isReal: boolean;
};

/** `caught`: the judge named the promise that the break names. Nothing else counts. */
export type Tried = {
  readonly tag: "caught" | "not caught" | "could not run";
  readonly why: string;
};

async function readBreaks(folder: string): Promise<Array<Break>> {
  const names = (await readdir(folder)).filter((name) => name.endsWith(".patch")).toSorted();

  return Promise.all(
    names.map(async (name) => {
      const file = join(folder, name);
      const text = await readFile(file, "utf8");
      const promise = /^Promise: (?<id>\S+)$/mu.exec(text)?.groups?.["id"];

      if (promise === undefined) {
        throw new CouldNotRun(`${name} does not name its promise`);
      }

      return {
        ...{ name: basename(name, ".patch"), file, promise },
        isReal: /^\+\+\+ b\/(?:packages\/journal|lab\/storage)/mu.test(text),
      };
    }),
  );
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

export async function tryBreak({ file, promise, isReal }: Break): Promise<Tried> {
  const { code, output, problem } = await run([
    join(import.meta.dirname, "../main.ts"),
    ...["--break", file, "--json", "--all", "--quick", "--partial", "--lenient"],
    ...(isReal ? ["--real", "--stories", "300"] : ["--stories", "2000"]),
  ]);

  if (code === exitCodes["could not run"]) {
    return { tag: "could not run", why: problem.trim() };
  }

  const troubles = output
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .flatMap((line) => {
      const read = safeParse(Line, JSON.parse(line));

      return read.success ? [read.output.trouble] : [];
    });

  const words = troubles.map((trouble) =>
    "promise" in trouble
      ? `${trouble.promise} (${trouble.what})`
      : `${trouble.tag} (${trouble.seen})`,
  );

  const isCaught =
    code === exitCodes.broken &&
    troubles.some((trouble) => "promise" in trouble && trouble.promise === promise);

  return isCaught
    ? { tag: "caught", why: promise }
    : { tag: "not caught", why: words.join(", ") || "every promise was kept" };
}

/** Says for each deliberate break of the repository whether the judge catches it. */
export async function tryBreaks(root: string): Promise<number> {
  const folders = [join(root, "lab/guard/breaks"), join(root, "lab/sim/breaks")];
  const waiting = (await Promise.all(folders.map(readBreaks))).flat();
  const reasons = new Map(Object.entries(blind));
  const seen = new Map<string, Tried>();
  const names = new Set(waiting.map(({ name }) => name));

  async function work(): Promise<void> {
    for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
      const tried = await tryBreak(next);

      seen.set(next.name, tried);
      console.log(`${tried.tag}: ${next.name}\n  ${tried.why.split("\n")[0]}`);
    }
  }

  await Promise.all(Array.from({ length: availableParallelism() }, work));

  const wrong = [
    ...[...seen].flatMap(([name, { tag, why }]) => {
      if (tag === "could not run") {
        return [`could not run: ${name}: ${why}`];
      }

      if (tag === "not caught" && !reasons.has(name)) {
        return [`not caught, and lab/sim/src/blind.ts does not say why: ${name}`];
      }

      return tag === "caught" && reasons.has(name)
        ? [`caught now, take it out of lab/sim/src/blind.ts: ${name}`]
        : [];
    }),
    ...[...reasons.keys()].flatMap((name) =>
      names.has(name) ? [] : [`lab/sim/src/blind.ts names a break that does not exist: ${name}`],
    ),
  ];

  const caught = [...seen.values()].filter(({ tag }) => tag === "caught").length;

  console.log(`\nBreaks: ${seen.size}. Caught: ${caught}. Left to another check: ${reasons.size}`);

  for (const each of wrong) {
    console.log(each);
  }

  if ([...seen.values()].some(({ tag }) => tag === "could not run")) {
    return exitCodes["could not run"];
  }

  return wrong.length > 0 ? exitCodes.incomplete : exitCodes.kept;
}
