import { relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { custom, function_, is, object, safeParse } from "valibot";

import { check, CheckerBroken } from "./check.ts";
import type { Found, Result, Source } from "./check.ts";
import type { Core } from "./core.ts";
import { notReachable } from "./coverage.ts";
import { fixedCases } from "./fixed.ts";
import { wideCases } from "./fixed-wide.ts";
import { printFailure, printOps } from "./print.ts";

const usage = `node model/src/main.ts --core <file> [options]

  --core <file>      a module that exports openCore(wrong?: string): Core
  --wrong <name>     plant this wrong answer in the core
  --seed <n>         first seed, 1 when not given
  --sequences <n>    generated sequences, one seed each, 300 when not given
  --steps <n>        steps in each sequence, 60 when not given
  --wide             also run the cases that take minutes, as the daily run does
  --partial          do not fail when a case never occurred

It exits with 0 for good, 1 for a difference or a case that never occurred,
and 2 when it could not run. A core that never ends needs a time limit from outside.`;

const CoreModule = object({
  openCore: custom<(wrong?: string, attempt?: object) => Core>((value) => is(function_(), value)),
});

const wholeNumber = (text: string, name: string): number => {
  const number = Number(text);

  if (Number.isSafeInteger(number) && number >= 0) {
    return number;
  }

  throw new Error(`--${name} needs a whole number`);
};

const readOptions = () => {
  const { values } = parseArgs({
    options: {
      core: { type: "string" },
      wrong: { type: "string" },
      seed: { type: "string", default: "1" },
      sequences: { type: "string", default: "300" },
      steps: { type: "string", default: "60" },
      wide: { type: "boolean", default: false },
      partial: { type: "boolean", default: false },
      help: { type: "boolean", default: false },
    },
  });

  return {
    ...values,
    plan: {
      seed: wholeNumber(values.seed, "seed"),
      sequences: wholeNumber(values.sequences, "sequences"),
      steps: wholeNumber(values.steps, "steps"),
      fixed: true,
      wide: values.wide,
    },
  };
};

type Options = ReturnType<typeof readOptions>;

const quoted = (text: string): string =>
  /^[\w./:-]+$/.test(text) ? text : `'${text.replaceAll("'", String.raw`'\''`)}'`;

const nameOf = (source: Source): string =>
  source.tag === "seed" ? `Seed ${source.seed}` : `Fixed case: ${source.name}`;

const replayOf = (source: Source, { core, wrong, plan }: Options & { core: string }): string =>
  [
    `Replay: node ${quoted(relative(process.cwd(), import.meta.filename))}`,
    `--core ${quoted(core)}`,
    ...(wrong === undefined ? [] : [`--wrong ${quoted(wrong)}`]),
    ...(source.tag === "seed"
      ? [`--seed ${source.seed} --sequences 1 --steps ${plan.steps}`]
      : [source.tag === "wide" ? "--sequences 0 --wide" : "--sequences 0"]),
    "--partial",
  ].join(" ");

const headlines = {
  differs: "The core and the model differ.",
  "breaks a rule": "The core breaks a rule that needs no model.",
  stops: "The core stopped.",
} as const;

const printFound = (
  { source, first, ops, failure, shorter, trouble }: Found,
  replay: string,
): string =>
  [
    headlines[first.how],
    `${nameOf(source)} failed first at step ${first.step + 1}: ${first.where}`,
    "",
    printOps(ops),
    "",
    printFailure(failure),
    "",
    ...(shorter
      ? [
          "Shorter, but with other values, so it can be another mistake:",
          "",
          printOps(shorter.ops),
          "",
          printFailure(shorter.failure),
          "",
        ]
      : []),
    ...(trouble ? [`It may not be the shortest, because shrinking broke: ${trouble.message}`] : []),
    replay,
  ].join("\n");

const print = (text: string): void => {
  process.stdout.write(`${text}\n`);
};

const main = async (): Promise<number> => {
  const options = readOptions();
  const { core, wrong, plan, partial, help } = options;

  if (help || core === undefined) {
    print(usage);

    return help ? 0 : 2;
  }

  const module = safeParse(CoreModule, await import(pathToFileURL(resolve(core)).href));

  if (!module.success) {
    throw new Error(`${core} does not export openCore`);
  }

  const start = performance.now();
  let result: Result;

  try {
    result = check((attempt) => module.output.openCore(wrong, attempt), plan);
  } catch (error) {
    if (error instanceof Error && CheckerBroken.is(error)) {
      print(`The comparison itself broke at ${nameOf(error.source)}.`);
      print(replayOf(error.source, { ...options, core }));
    }

    throw error;
  }

  const { coverage, passed, found } = result;
  const seconds = ((performance.now() - start) / 1000).toFixed(1);

  if (found) {
    print(printFound(found, replayOf(found.source, { ...options, core })));

    return 1;
  }

  for (const [name, count] of coverage.counts) {
    const reason = notReachable.get(name);
    print(`${String(count).padStart(9)}  ${name}${reason ? ` (not reachable: ${reason})` : ""}`);
  }

  const { inputs, edits, changes } = coverage;
  const from = plan.sequences === 0 ? "" : `, from seed ${plan.seed}`;
  const allFixed = Object.keys({ ...fixedCases, ...(plan.wide && wideCases) }).length;
  print(`\n${passed.seeds} of ${plan.sequences} sequences passed${from}.`);
  print(`${passed.fixed} of ${allFixed} fixed cases passed.`);
  print(`${inputs} inputs, ${edits} edits, ${changes} changes in ${seconds} s. No difference.`);

  const missing = coverage.missing();

  if (missing.length === 0 || partial) {
    return 0;
  }

  print(`\nThese cases never occurred, so this run proves nothing about them:`);

  for (const name of missing) {
    print(`  ${name}`);
  }

  return 1;
};

try {
  process.exitCode = await main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 2;
}
