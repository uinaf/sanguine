import { mkdir, writeFile } from "node:fs/promises";
import { relative } from "node:path";
import { parseArgs } from "node:util";

import { CheckerBroken, nameOf, sourcesOf } from "./check.ts";
import type { Found, Source } from "./check.ts";
import { checkParallel } from "./check-parallel.ts";
import type { ParallelResult } from "./check-parallel.ts";
import { notReachable } from "./coverage.ts";
import { fixedCases } from "./fixed.ts";
import { loadCore } from "./load.ts";
import { printFailure, printOps } from "./print.ts";

const usage = `node model/src/main.ts --core <file> [options]

  --core <file>      a module that exports openCore(), which gives a Core or a promise of one
  --seed <n>         first seed, 1 when not given
  --sequences <n>    generated sequences, one seed each, 300 when not given
  --steps <n>        steps in each sequence, 60 when not given
  --jobs <n>         concurrent checks, by default one per processor up to four
  --partial          do not fail when a case never occurred
  --part i/n         run one part and write its coverage for CI to combine

It exits with 0 for good, 1 for a difference, a missing case or a case marked
unreachable that occurred even with --partial, and 2 when it could not run.
A difference counts more than a thread that broke
beside it, because it stands on its own. A core that never ends needs a time limit from outside.`;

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
      seed: { type: "string", default: "1" },
      sequences: { type: "string", default: "300" },
      steps: { type: "string", default: "60" },
      jobs: { type: "string" },
      partial: { type: "boolean", default: false },
      part: { type: "string" },
      help: { type: "boolean", default: false },
    },
  });

  let part;

  if (values.part !== undefined) {
    const match = /^([1-9]\d*)\/([1-9]\d*)$/u.exec(values.part);
    const index = Number(match?.[1]);
    const total = Number(match?.[2]);

    if (!Number.isSafeInteger(total) || index > total || values.partial) {
      throw new Error("expected --part i/n with 1 <= i <= n and no --partial");
    }

    part = { index, total };
  }

  return {
    ...values,
    jobs: values.jobs === undefined ? undefined : Math.max(1, wholeNumber(values.jobs, "jobs")),
    plan: {
      seed: wholeNumber(values.seed, "seed"),
      sequences: wholeNumber(values.sequences, "sequences"),
      steps: wholeNumber(values.steps, "steps"),
      fixed: true,
      ...(part ? { part } : null),
    },
  };
};

type Options = ReturnType<typeof readOptions>;

const quoted = (text: string): string =>
  /^[\w./:-]+$/.test(text) ? text : `'${text.replaceAll("'", String.raw`'\''`)}'`;

const replayOf = (source: Source, { core, plan }: Options & { core: string }): string =>
  [
    `Replay: node ${quoted(relative(process.cwd(), import.meta.filename))}`,
    `--core ${quoted(core)}`,
    ...(source.tag === "seed"
      ? [`--seed ${source.seed} --sequences 1 --steps ${plan.steps}`]
      : ["--sequences 0"]),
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
  const { core, plan, jobs, partial, help } = options;

  if (help || core === undefined) {
    print(usage);

    return help ? 0 : 2;
  }

  await loadCore(core);

  const start = performance.now();
  let result: ParallelResult;

  try {
    result = await checkParallel(core, plan, jobs);
  } catch (error) {
    if (error instanceof Error && CheckerBroken.is(error)) {
      print(`The comparison itself broke at ${nameOf(error.source)}.`);
      print(replayOf(error.source, { ...options, core }));
    }

    throw error;
  }

  const { coverage, passed, found, troubles } = result;
  const seconds = ((performance.now() - start) / 1000).toFixed(1);

  if (found) {
    print(printFound(found, replayOf(found.source, { ...options, core })));
    print(troubles.map((trouble) => `\nThe run is not complete: ${trouble}`).join(""));

    return 1;
  }

  for (const [name, count] of coverage.counts) {
    const reason = notReachable.get(name);
    print(`${String(count).padStart(9)}  ${name}${reason ? ` (not reachable: ${reason})` : ""}`);
  }

  const { inputs, edits, changes } = coverage;
  const sources = sourcesOf(plan);
  const seeds = sources.filter((source) => source.tag === "seed").length;
  const from = plan.part || seeds === 0 ? "" : `, from seed ${plan.seed}`;
  const allFixed = sources.length - seeds;
  print(`\n${passed.seeds} of ${seeds} sequences passed${from}.`);
  print(`${passed.fixed} of ${allFixed} fixed cases passed.`);
  print(`${inputs} inputs, ${edits} edits, ${changes} changes in ${seconds} s. No difference.`);

  const unexpected = coverage.unexpected();

  if (unexpected.length > 0) {
    print(`\nCases marked unreachable occurred: ${unexpected.join(", ")}`);

    return 1;
  }

  const missing = coverage.missing();

  if (plan.part) {
    if (passed.seeds !== seeds || passed.fixed !== allFixed || sources.length === 0) {
      throw new Error("incomplete model part");
    }

    const required = [...coverage.counts.keys()].filter((name) => !notReachable.has(name));

    const report = {
      ...plan.part,
      expected: plan.sequences + Object.keys(fixedCases).length,
      sources: sources.map(nameOf),
      required,
      seen: required.filter((name) => !missing.includes(name)),
    };

    await mkdir(".sanguine/model", { recursive: true });
    await writeFile(`.sanguine/model/${plan.part.index}.json`, JSON.stringify(report));
    print("Coverage is checked across all parts.");

    return 0;
  }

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
