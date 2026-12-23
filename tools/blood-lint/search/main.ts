import { appendFile, writeFile } from "node:fs/promises";
import { availableParallelism } from "node:os";
import { parseArgs } from "node:util";

import { integer, object, optional, parse, pipe, string, toNumber, minValue } from "valibot";

import { CouldNotRun, exit, runMain } from "../../exit.ts";
import { lint } from "../src/lint.ts";
import { loadBuilt } from "../src/load.ts";
import { type Case, type Outcome, runCases } from "./compile.ts";
import { generate } from "./generate.ts";
import { fixedDeclarations, helpers } from "./helpers.ts";
import { generateKnown } from "./known.ts";
import { meaningOf } from "./meaning.ts";
import { printProgram } from "./program.ts";
import { randomFrom } from "./random.ts";

type Question = Case & { right: string | undefined; rule: string | undefined };

type Answer = Question & { outcome: Outcome; refusedBy: Array<string> };

const count = pipe(string(), toNumber(), integer(), minValue(0));

const settings = object({
  seed: optional(count, "0"),
  count: optional(count, "200"),
  batch: optional(count, "40"),
  workers: optional(count, String(Math.max(1, Math.floor(availableParallelism() / 2)))),
  out: optional(string()),
});

const knownShare = 0.25;

function ask(seed: number): Question | undefined {
  const random = randomFrom(seed);
  const id = `c${seed}`;

  if (random.chance(knownShare)) {
    const { rule, text } = generateKnown(random);

    return { id, text, rule, right: undefined };
  }

  const program = generate(random);
  const right = meaningOf(program);

  if (right === undefined) {
    return undefined;
  }

  const gap = (): string => (random.chance(0.15) ? (random.chance(0.3) ? " // note\n" : "\n") : "");

  const used = JSON.stringify([program.body, program.result]);

  const declared = Object.entries(helpers).flatMap(([key, { declare }]) =>
    used.includes(`"helper":"${key}"`) ? [declare(program.helpers.get(key) ?? key)] : [],
  );

  return {
    id,
    text: printProgram(program, `${fixedDeclarations}${declared.join("\n")}`, { gap }),
    right: String(right),
    rule: undefined,
  };
}

function kindOf({ outcome, right, rule }: Answer): string {
  if (outcome.tag === "refused") {
    return "refused by Blood";
  }

  if (outcome.native !== undefined && outcome.native !== outcome.wasm) {
    return "different on two targets";
  }

  if (rule !== undefined) {
    return `uses what ${rule} forbids`;
  }

  return outcome.wasm === right ? "right" : "wrong";
}

const isBad = (kind: string): boolean => !["right", "refused by Blood"].includes(kind);

await runMain(async () => {
  const { values } = parseArgs({
    options: {
      seed: { type: "string" },
      count: { type: "string" },
      batch: { type: "string" },
      workers: { type: "string" },
      out: { type: "string" },
      native: { type: "boolean", default: false },
    },
  });

  const { seed, count: wanted, batch, workers, out } = parse(settings, values);
  const { parser, std } = await loadBuilt();
  const tally = new Map<string, number>();
  const escaped: Array<Answer> = [];
  let next = seed;

  const refusals = ({ id, text }: Question): Array<string> => {
    const bytes = new TextEncoder().encode(`namespace ${id}\n${text}`);

    const { findings, unreadable } = lint(parser, std, [
      { path: id, bytes, kind: "source", core: true },
    ]);

    return [...findings.map(({ rule }) => rule), ...unreadable.map(({ reason }) => reason)];
  };

  const work = async (): Promise<void> => {
    while (next < seed + wanted) {
      const from = next;
      const size = Math.min(batch, seed + wanted - from);

      next += size;

      const questions = Array.from({ length: size }, (_, index) => ask(from + index)).filter(
        (question) => question !== undefined,
      );

      const outcomes = await runCases(questions, values.native);

      const answers = questions.flatMap((question): Array<Answer> => {
        const outcome = outcomes.get(question.id);

        return outcome === undefined
          ? []
          : [{ ...question, outcome, refusedBy: refusals(question) }];
      });

      for (const answer of answers) {
        const kind = kindOf(answer);

        const refused =
          answer.rule === undefined
            ? answer.refusedBy.some((rule) => rule !== "core-pure")
            : answer.refusedBy.includes(answer.rule);

        const line = `${kind}, ${refused ? "refused" : "accepted"} by the lint`;

        tally.set(line, (tally.get(line) ?? 0) + 1);

        if (isBad(kind) && !refused) {
          escaped.push(answer);
        }
      }

      if (out !== undefined) {
        await appendFile(out, answers.map((answer) => `${JSON.stringify(answer)}\n`).join(""));
      }
    }
  };

  if (out !== undefined) {
    await writeFile(out, "");
  }

  await Promise.all(Array.from({ length: workers }, work));

  for (const [line, times] of [...tally].toSorted(([a], [b]) => a.localeCompare(b))) {
    console.log(`${String(times).padStart(7)} ${line}`);
  }

  for (const { id, text, right, rule, outcome } of escaped.slice(0, 10)) {
    const got = outcome.tag === "ran" ? outcome.wasm : "";
    const reason = rule === undefined ? `the answer is ${got}, not ${right}` : `${rule} missed it`;

    console.error(`\n${id}: ${reason}\n${text}`);
  }

  if (escaped.length > 0) {
    console.error(`The lint accepts ${escaped.length} programs that it must refuse.`);

    return exit.failed;
  }

  if (![...tally.keys()].some((line) => line.startsWith("wrong,"))) {
    throw new CouldNotRun("no program gave a wrong answer, so this search proves nothing");
  }

  return exit.ok;
});
