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

/**
 * `caught`: the judge named the promise that the break names. Nothing else counts. `stopped`: a
 * loop did something forbidden or crashed, and no promise broke when the stories went on.
 */
export type Seen = "caught" | "another promise" | "stopped" | "not seen";

type Tried = { readonly tag: Seen | "could not run"; readonly why: string };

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

async function play({ file, isReal }: Break, ...more: ReadonlyArray<string>) {
  const { code, output, problem } = await run([
    join(import.meta.dirname, "../main.ts"),
    ...["--break", file, "--json", "--all", "--quick", "--partial"],
    ...(isReal ? ["--real", "--stories", "300"] : ["--stories", "2000"]),
    ...more,
  ]);

  const troubles = output
    .split("\n")
    .filter((line) => line.startsWith("{"))
    .flatMap((line) => {
      const read = safeParse(Line, JSON.parse(line));

      return read.success ? [read.output.trouble] : [];
    });

  return { code, problem: problem.trim(), troubles };
}

async function tryBreak(planted: Break): Promise<Tried> {
  const { code, problem, troubles } = await play(planted, "--lenient");
  const broken = troubles.flatMap((trouble) => ("promise" in trouble ? [trouble] : []));

  if (code === exitCodes["could not run"]) {
    return { tag: "could not run", why: problem };
  }

  if (broken.some(({ promise }) => promise === planted.promise)) {
    return { tag: "caught", why: planted.promise };
  }

  if (broken.length > 0) {
    return {
      tag: "another promise",
      why: broken.map(({ promise, what }) => `${promise} (${what})`).join(", "),
    };
  }

  const strict = await play(planted);
  const [stop] = strict.troubles.flatMap((trouble) => ("seen" in trouble ? [trouble] : []));

  return stop === undefined
    ? { tag: "not seen", why: "every promise was kept" }
    : { tag: "stopped", why: `${stop.tag}: ${stop.seen}` };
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
      const [listed = "caught", because = ""] = reasons.get(name) ?? [];

      if (tag === listed) {
        return [];
      }

      return tag === "could not run"
        ? [`could not run: ${name}: ${why}`]
        : [`${name}: ${tag}. lab/sim/src/blind.ts says: ${listed} ${because}`.trimEnd()];
    }),
    ...[...reasons.keys()].flatMap((name) =>
      names.has(name) ? [] : [`lab/sim/src/blind.ts names a break that does not exist: ${name}`],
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
