import { relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

import { custom, function_, is, object, safeParse } from "valibot";

import { check } from "./check.ts";
import type { Found, Plan } from "./check.ts";
import type { Core } from "./core.ts";
import { notReachable } from "./coverage.ts";
import { fixedCases } from "./fixed.ts";
import { printFailure, printOps } from "./print.ts";

const usage = `node model/src/main.ts --core <file> [options]

  --core <file>      a module that exports openCore(wrong?: string): Core
  --wrong <name>     plant this wrong answer in the core
  --seed <n>         first seed, 1 when not given
  --sequences <n>    generated sequences, one seed each, 300 when not given
  --steps <n>        steps in each sequence, 60 when not given
  --partial          do not fail when a case never occurred

It exits with 0 for good, 1 for a difference or a case that never occurred,
and 2 when it could not run.`;

const CoreModule = object({
  openCore: custom<(wrong?: string) => Core>((value) => is(function_(), value)),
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
    },
  };
};

const printFound = (found: Found, core: string, wrong: string | undefined, plan: Plan): string => {
  const { source } = found;

  const replay = [
    `node ${relative(process.cwd(), import.meta.filename)}`,
    `--core ${core}`,
    ...(wrong === undefined ? [] : [`--wrong ${wrong}`]),
    ...(source.tag === "seed"
      ? [`--seed ${source.seed} --sequences 1 --steps ${plan.steps}`]
      : ["--sequences 0"]),
    "--partial",
  ];

  return [
    found.by === "model" ? "The core and the model differ." : "The core breaks its own promise.",
    source.tag === "seed" ? `Seed ${source.seed}` : `Fixed case: ${source.name}`,
    "",
    printOps(found.ops),
    "",
    printFailure(found.failure),
    "",
    `Replay: ${replay.join(" ")}`,
  ].join("\n");
};

const print = (text: string): void => {
  process.stdout.write(`${text}\n`);
};

const main = async (): Promise<number> => {
  const { core, wrong, plan, partial, help } = readOptions();

  if (help || core === undefined) {
    print(usage);

    return help ? 0 : 2;
  }

  const module = safeParse(CoreModule, await import(pathToFileURL(resolve(core)).href));

  if (!module.success) {
    throw new Error(`${core} does not export openCore`);
  }

  const start = performance.now();
  const { coverage, found } = check(() => module.output.openCore(wrong), plan);
  const seconds = ((performance.now() - start) / 1000).toFixed(1);

  if (found) {
    print(printFound(found, core, wrong, plan));

    return 1;
  }

  for (const [name, count] of coverage.counts) {
    const reason = notReachable.get(name);
    print(`${String(count).padStart(9)}  ${name}${reason ? ` (not reachable: ${reason})` : ""}`);
  }

  const { inputs, edits, changes } = coverage;
  const last = plan.seed + plan.sequences - 1;
  const seeds = plan.sequences === 0 ? "No seeds" : `Seeds ${plan.seed} to ${last}`;
  print(`\n${seeds}, and ${Object.keys(fixedCases).length} fixed cases.`);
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
