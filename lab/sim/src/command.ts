import { writeFile } from "node:fs/promises";

import { CouldNotRun } from "../../../tools/exit.ts";
import { findGaps } from "./cases.ts";
import { known } from "./fixed.ts";
import { openModule } from "./module.ts";
import { type Found, type Plan, play } from "./play.ts";
import { shrink } from "./shrink.ts";
import { fromToken, type Story, tell, toToken } from "./story.ts";
import { reportVerdict } from "./report.ts";
import { codeOf, exitCodes, kindOf, promiseOf, tellTrouble, type Trouble } from "./verdict.ts";
import { type Options, runStory } from "./world.ts";

export type Values = {
  readonly stories: string;
  readonly from: string;
  readonly servers: string;
  readonly minutes?: string | undefined;
  readonly least: string;
  readonly "counts-to"?: string | undefined;
  readonly "no-fixed"?: boolean | undefined;
  readonly "undo-every"?: string | undefined;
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
  readonly core?: string | undefined;
  readonly planted?: string | undefined;
  /** The command that plays the story of a token again. */
  readonly again: (token: string) => string;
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

function minutesIn(text: string): number {
  const minutes = Number(text);

  if (!(minutes > 0 && minutes <= 600)) {
    throw new CouldNotRun("--minutes needs a number above 0 and at most 600");
  }

  return minutes;
}

async function report(
  { promise: name, lenient, partial }: Values,
  troubles: ReadonlyArray<Trouble>,
  isWhole: boolean,
): Promise<void> {
  if (name === undefined) {
    return;
  }

  const promise = promiseOf(name);

  if (promise === undefined) {
    throw new CouldNotRun(`the judge does not know the promise "${name}"`);
  }

  await reportVerdict(promise, troubles, isWhole && !lenient && !partial);
}

export function sayLenient(troubles: ReadonlyArray<Trouble>, noted: number): string {
  const broken = troubles.filter(({ tag }) => tag === "broken").length;

  return [
    `Diagnosis with --lenient, no verdict. Broken promises: ${broken}.`,
    `Unfinished stories: ${troubles.length - broken}.`,
    `Only noted: ${noted} forbidden calls or reported problems.`,
  ].join(" ");
}

const codeOfRun = (code: number, noted: number): number =>
  code === exitCodes.kept && noted > 0 ? exitCodes.incomplete : code;

async function replay(options: Options, token: string, values: Values): Promise<number> {
  const { trace, json, lenient } = values;
  const story = fromToken(token);

  const { troubles, digest, lines, noted } = await runStory(story, {
    ...options,
    keepLines: trace,
  });

  await report(values, troubles, troubles.length === 0);

  if (json) {
    console.log(JSON.stringify({ token, troubles, digest, noted }));

    return codeOfRun(codeOf(troubles), noted);
  }

  console.log(tell(story));

  if (trace) {
    console.log(`\n${lines.join("")}`);
  }

  const end = lenient ? sayLenient(troubles, noted) : "Every promise was kept";
  const seen = troubles.map(tellTrouble);

  console.log(`\n${[...seen, ...(lenient || seen.length === 0 ? [end] : [])].join("\n")}`);
  console.log(`Trace: ${digest}`);

  return codeOfRun(codeOf(troubles), noted);
}

const words = (list: ReadonlyArray<Trouble>): string => list.map(tellTrouble).join("\n");

async function explain(
  options: Options,
  { name, story, troubles }: Found,
  trouble: Trouble,
  values: Values,
): Promise<void> {
  const { quick, json, again } = values;
  const tryStory = async (next: Story) => (await runStory(next, options)).troubles;

  if (words(await tryStory(story)) !== words(troubles)) {
    throw new CouldNotRun(
      `${name} broke once and not again, so a run is not repeatable. ${words(troubles).replaceAll(/\s*\n\s*/gu, ". ")}`,
    );
  }

  const small = quick ? { story, trouble } : await shrink(story, trouble, tryStory);
  const [token, first] = [toToken(small.story), toToken(story)];

  if (json) {
    console.log(
      JSON.stringify({ name, token, first, trouble: small.trouble, replay: again(token) }),
    );

    return;
  }

  console.log(`\nIn ${name}`);
  console.log(tellTrouble(small.trouble));
  console.log(tell(small.story));
  console.log(`Replay: ${again(token)}`);

  if (first !== token) {
    console.log(`The whole story: ${again(first)}`);
  }
}

async function playKnown(options: Options): Promise<number> {
  let wrong = 0;

  for (const { name, issues, seen, story } of known) {
    const { troubles } = await runStory(story, options);
    const now = troubles.map((trouble) => `${kindOf(trouble)}: ${trouble.seen}`);

    if (now.join("\n") === seen.join("\n")) {
      console.log(`still fails: ${name} (${issues})`);
    } else {
      wrong += 1;
      console.log(
        now.length === 0
          ? `passes now: ${name} (${issues})\n  Move it to the fixed cases in lab/sim/src/fixed.ts`
          : `fails in another way: ${name} (${issues})\n  ${now.join("\n  ")}`,
      );
    }
  }

  const { found } = await play(options, { from: 1, stories: 500, servers: 2, all: true });

  for (const { name, story, troubles } of found) {
    wrong += 1;
    console.log(`fails with two servers: ${name}\n${words(troubles)}\n${toToken(story)}`);
  }

  console.log(
    `\nKnown failures: ${known.length}. Generated: ${found.length}. Not as listed: ${wrong}`,
  );

  return wrong > 0 ? exitCodes.incomplete : exitCodes.kept;
}

function newProgress(from: number, start: number): NonNullable<Plan["onPlayed"]> {
  let saidAt = start;
  let known = 0;

  return (stories, found) => {
    for (const { name, troubles } of found.slice(known)) {
      console.error(`trouble in ${name}: ${troubles.map(kindOf).join("; ")}`);
    }

    known = found.length;

    if (performance.now() - saidAt >= 60_000) {
      saidAt = performance.now();
      console.error(
        `${Math.round((saidAt - start) / 60_000)} min: ${stories} stories from seed ${from}, with trouble: ${known}`,
      );
    }
  };
}

async function playStories(options: Options, values: Values): Promise<number> {
  const { all, json } = values;
  const start = performance.now();
  const from = wholeNumber("from", values.from);
  const least = wholeNumber("least", values.least, { least: 1 });

  const until =
    values.minutes === undefined ? Infinity : start + minutesIn(values.minutes) * 60_000;

  const undoEvery =
    values["undo-every"] === undefined
      ? undefined
      : wholeNumber("undo-every", values["undo-every"], { least: 1 });

  const plan = {
    ...{ all, from },
    stories: wholeNumber("stories", values.stories, { least: 1 }),
    servers: wholeNumber("servers", values.servers, { least: 1, most: 2 }),
    ...(values["no-fixed"] === true ? { fixed: false } : null),
    ...(undoEvery === undefined ? null : { undoEvery }),
  };

  const { stories, counts, found, events, digest, noted } = await play(options, {
    ...plan,
    isOver: () => performance.now() >= until,
    onPlayed: newProgress(from, start),
  });

  const seconds = ((performance.now() - start) / 1000).toFixed(1);

  if (values["counts-to"] !== undefined) {
    const played = {
      stories,
      from,
      found: found.length,
      counts: Object.fromEntries(counts),
      fixed: plan.servers === 1 && plan.fixed !== false,
    };

    await writeFile(values["counts-to"], JSON.stringify(played));
  }

  if (found.length > 0) {
    console.error(`played ${stories} stories from seed ${from}, with trouble: ${found.length}`);
  }

  const seen = found.flatMap((each) => each.troubles.map((trouble) => ({ each, trouble })));
  const kinds = Map.groupBy(seen, ({ trouble }) => kindOf(trouble));

  for (const [, [first]] of kinds) {
    if (first !== undefined) {
      await explain(options, first.each, first.trouble, values);
    }
  }

  const gaps =
    found.length > 0 || values.partial || plan.servers > 1 || plan.undoEvery === 1
      ? []
      : findGaps(counts, stories);

  if (until < Infinity && stories < Math.min(least, plan.stories) && (all || found.length === 0)) {
    gaps.push(
      `no answer, too few stories: ${stories} in ${values.minutes} minutes, and it needs ${least}`,
    );
  }

  const troubles = seen.map(({ trouble }) => trouble);
  const code = codeOf(troubles);
  const whole = codeOfRun(code, noted + gaps.length);

  await report(values, troubles, whole === exitCodes.kept);

  if (json) {
    console.log(
      JSON.stringify({ ...plan, stories, events, digest, found: found.length, gaps, noted }),
    );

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
    console.log(
      `\n${what}: ${new Set(list.map(({ each }) => each)).size} stories, such as ${list[0]?.each.name}`,
    );
  }

  console.log(
    `\n${stories} stories from seed ${from}, ${events} events, ${seconds} s. Stories with trouble: ${found.length}`,
  );
  console.log(`Trace: ${digest}`);

  if (values.lenient) {
    console.log(sayLenient(troubles, noted));
  }

  return whole;
}

export async function runCommand(values: Values, onStart: (story: Story) => void): Promise<number> {
  const options = {
    module: await openModule({ given: values.core, planted: values.planted }),
    real: values.real,
    lenient: values.lenient,
    onStart,
  };

  if (values.replay !== undefined) {
    return replay(options, values.replay, values);
  }

  return values.known ? playKnown(options) : playStories(options, values);
}
