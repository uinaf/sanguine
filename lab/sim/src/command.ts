import { readFile } from "node:fs/promises";
import { join, relative } from "node:path";

import { CouldNotRun } from "../../../tools/exit.ts";
import { tryBreaks } from "./breaks.ts";
import { findGaps } from "./cases.ts";
import { known } from "./fixed.ts";
import { type Found, play } from "./play.ts";
import { shrink } from "./shrink.ts";
import { fromToken, type Story, tell, toToken } from "./story.ts";
import { reportVerdict } from "./report.ts";
import { codeOf, exitCodes, kindOf, promiseOf, tellTrouble, type Trouble } from "./verdict.ts";
import { type Options, runStory } from "./world.ts";

const root = join(import.meta.dirname, "../../..");

export type Values = {
  readonly stories: string;
  readonly from: string;
  readonly servers: string;
  readonly real: boolean;
  readonly all: boolean;
  readonly quick: boolean;
  readonly partial: boolean;
  readonly lenient: boolean;
  readonly replay?: string | undefined;
  readonly promise?: string | undefined;
  readonly trace: boolean;
  readonly counts: boolean;
  readonly json: boolean;
  readonly known: boolean;
  readonly breaks: boolean;
  readonly break: ReadonlyArray<string>;
  readonly core: string;
};

function wholeNumber(
  name: string,
  text: string,
  { least = 0, most = Number.MAX_SAFE_INTEGER } = {},
): number {
  const number = Number(text);

  if (!/^\d+$/u.test(text) || number < least || number > most) {
    throw new CouldNotRun(`--${name} needs a whole number from ${least} to ${most}`);
  }

  return number;
}

async function openModule(core: string): Promise<WebAssembly.Module> {
  const bytes = await readFile(core).catch((cause: unknown) => {
    throw new CouldNotRun(`there is no core at ${core}. Run: pnpm verify`, { cause });
  });

  return WebAssembly.compile(bytes);
}

async function report(name: string | undefined, troubles: ReadonlyArray<Trouble>): Promise<void> {
  if (name === undefined) {
    return;
  }

  const promise = promiseOf(name);

  if (promise === undefined) {
    throw new CouldNotRun(`the judge does not know the promise "${name}"`);
  }

  await reportVerdict(promise, troubles);
}

async function replay(
  options: Options,
  token: string,
  { trace, json, promise }: Values,
): Promise<number> {
  const story = fromToken(token);
  const { trouble, digest, lines } = await runStory(story, { ...options, keepLines: trace });

  await report(promise, trouble === undefined ? [] : [trouble]);

  if (json) {
    console.log(JSON.stringify({ token, trouble: trouble ?? null, digest }));

    return codeOf(trouble === undefined ? [] : [trouble]);
  }

  console.log(tell(story));

  if (trace) {
    console.log(`\n${lines.join("")}`);
  }

  console.log(`\n${trouble === undefined ? "Every promise was kept" : tellTrouble(trouble)}`);
  console.log(`Trace: ${digest}`);

  return codeOf(trouble === undefined ? [] : [trouble]);
}

async function explain(
  options: Options,
  { name, story, trouble }: Found,
  values: Values,
): Promise<void> {
  const { real, lenient, quick, json } = values;
  const tryStory = async (next: Story) => (await runStory(next, options)).trouble;

  if ((await tryStory(story))?.seen !== trouble.seen) {
    throw new CouldNotRun(`${name} broke once and not again, so a run is not repeatable`);
  }

  const small = quick ? { story, trouble } : await shrink(story, trouble, tryStory);

  const token = toToken(small.story);

  const command = [
    "node lab/sim/main.ts",
    ...values.break.map((patch) => `--break ${relative(process.cwd(), patch)}`),
    ...(real ? ["--real"] : []),
    ...(lenient ? ["--lenient"] : []),
    `--replay ${token}`,
  ].join(" ");

  if (json) {
    console.log(JSON.stringify({ name, token, trouble: small.trouble, replay: command }));

    return;
  }

  console.log(`\nIn ${name}`);
  console.log(tellTrouble(small.trouble));
  console.log(tell(small.story));
  console.log(`Replay: ${command}`);
}

async function playKnown(options: Options): Promise<number> {
  let wrong = 0;

  for (const { name, issues, what, seen, story } of known) {
    const { trouble } = await runStory(story, options);

    if (trouble?.tag === "broken" && trouble.what === what && trouble.seen === seen) {
      console.log(`still fails: ${name} (${issues})`);
    } else {
      wrong += 1;
      console.log(
        trouble === undefined
          ? `passes now: ${name} (${issues})\n  Move it to the fixed cases in lab/sim/src/fixed.ts`
          : `fails with another message: ${name} (${issues})\n  ${tellTrouble(trouble)}`,
      );
    }
  }

  console.log(`\nKnown failures: ${known.length}. Not as listed: ${wrong}`);

  return wrong > 0 ? exitCodes.incomplete : exitCodes.kept;
}

async function playStories(options: Options, values: Values): Promise<number> {
  const { all, json } = values;

  const plan = {
    all,
    from: wholeNumber("from", values.from),
    stories: wholeNumber("stories", values.stories, { least: 1 }),
    servers: wholeNumber("servers", values.servers, { least: 1, most: 2 }),
  };

  const start = performance.now();
  const { counts, found, events, digest } = await play(options, plan);
  const seconds = ((performance.now() - start) / 1000).toFixed(1);
  const kinds = Map.groupBy(found, ({ trouble }) => kindOf(trouble));

  for (const [, [first]] of kinds) {
    if (first !== undefined) {
      await explain(options, first, values);
    }
  }

  await report(
    values.promise,
    found.map(({ trouble }) => trouble),
  );

  const gaps =
    found.length > 0 || values.partial || plan.servers > 1 ? [] : findGaps(counts, plan.stories);

  const code = codeOf(found.map(({ trouble }) => trouble));
  const whole = code === exitCodes.kept && gaps.length > 0 ? exitCodes.incomplete : code;

  if (json) {
    console.log(JSON.stringify({ ...plan, events, digest, found: found.length, gaps }));

    return whole;
  }

  if (values.counts) {
    for (const [name, count] of [...counts].toSorted(([one], [other]) =>
      one.localeCompare(other, "en"),
    )) {
      console.log(`${String(count).padStart(9)}  ${name}`);
    }
  }

  for (const gap of gaps) {
    console.log(gap);
  }

  for (const [what, list] of kinds) {
    console.log(`\n${what}: ${list.length} stories, such as ${list[0]?.name}`);
  }

  console.log(
    `\n${plan.stories} stories from seed ${plan.from}, ${events} events, ${seconds} s. Stories with trouble: ${found.length}`,
  );
  console.log(`Trace: ${digest}`);

  return whole;
}

export async function runCommand(values: Values, onStart: (story: Story) => void): Promise<number> {
  if (values.breaks) {
    return tryBreaks(root);
  }

  const options = {
    module: await openModule(values.core),
    real: values.real,
    lenient: values.lenient,
    onStart,
  };

  if (values.replay !== undefined) {
    return replay(options, values.replay, values);
  }

  return values.known ? playKnown(options) : playStories(options, values);
}
