import { readFile } from "node:fs/promises";
import { join, relative } from "node:path";

import { CouldNotRun, exit } from "../../../tools/exit.ts";
import { tryBreaks } from "./breaks.ts";
import { findGaps } from "./cases.ts";
import { known } from "./fixed.ts";
import { type Found, play } from "./play.ts";
import { shrink } from "./shrink.ts";
import { fromToken, type Story, tell, toToken } from "./story.ts";
import { runStory } from "./world.ts";

const root = join(import.meta.dirname, "../../..");

export type Values = {
  readonly stories: string;
  readonly from: string;
  readonly servers: string;
  readonly real: boolean;
  readonly all: boolean;
  readonly quick: boolean;
  readonly partial: boolean;
  readonly replay?: string | undefined;
  readonly trace: boolean;
  readonly known: boolean;
  readonly breaks: boolean;
  readonly break: ReadonlyArray<string>;
  readonly core: string;
};

function wholeNumber(name: string, text: string, most = Number.MAX_SAFE_INTEGER): number {
  const number = Number(text);

  if (!Number.isSafeInteger(number) || number < 0 || number > most) {
    throw new CouldNotRun(`--${name} needs a whole number up to ${most}`);
  }

  return number;
}

async function openModule(core: string): Promise<WebAssembly.Module> {
  const bytes = await readFile(core).catch((cause: unknown) => {
    throw new CouldNotRun(`there is no core at ${core}. Run: pnpm verify`, { cause });
  });

  return WebAssembly.compile(bytes);
}

async function replay(
  module: WebAssembly.Module,
  token: string,
  { real, trace }: Values,
): Promise<number> {
  const story = fromToken(token);
  const { broken, digest, lines } = await runStory(story, { module, real, keepLines: trace });

  console.log(tell(story));

  if (trace) {
    console.log(`\n${lines.join("")}`);
  }

  console.log(`\n${broken === undefined ? "Nothing broke" : `${broken.what}: ${broken.why}`}`);
  console.log(`Trace: ${digest}`);

  return broken === undefined ? exit.ok : exit.failed;
}

async function explain(
  module: WebAssembly.Module,
  { name, story, broken }: Found,
  values: Values,
): Promise<void> {
  const { real, quick } = values;
  const tryStory = async (next: Story) => (await runStory(next, { module, real })).broken;

  if ((await tryStory(story))?.why !== broken.why) {
    throw new CouldNotRun(`${name} broke once and not again, so a run is not repeatable`);
  }

  const small = quick ? { story, broken } : await shrink(story, broken, tryStory);

  const command = [
    "node lab/sim/main.ts",
    ...values.break.map((patch) => `--break ${relative(process.cwd(), patch)}`),
    ...(real ? ["--real"] : []),
    `--replay ${toToken(small.story)}`,
  ].join(" ");

  console.log(`\nBroken promise in ${name}: ${small.broken.what}: ${small.broken.why}`);
  console.log(tell(small.story));
  console.log(`Replay: ${command}`);
}

async function playKnown(module: WebAssembly.Module): Promise<number> {
  let wrong = 0;

  for (const { name, issues, what, why, story } of known) {
    const { broken } = await runStory(story, { module });

    if (broken?.what === what && broken.why === why) {
      console.log(`still fails: ${name} (${issues})`);
    } else {
      wrong += 1;
      console.log(
        broken === undefined
          ? `passes now: ${name} (${issues})\n  Move it to the fixed cases in lab/sim/src/fixed.ts`
          : `fails with another message: ${name} (${issues})\n  ${broken.what}: ${broken.why}`,
      );
    }
  }

  console.log(`\nKnown failures: ${known.length}. Not as listed: ${wrong}`);

  return wrong > 0 ? exit.failed : exit.ok;
}

async function playStories(module: WebAssembly.Module, values: Values): Promise<number> {
  const { real, all } = values;

  const plan = {
    ...{ real, all },
    from: wholeNumber("from", values.from),
    stories: wholeNumber("stories", values.stories),
    servers: wholeNumber("servers", values.servers, 2),
  };

  const start = performance.now();
  const { counts, found, events, digest } = await play(module, plan);
  const seconds = ((performance.now() - start) / 1000).toFixed(1);
  const kinds = Map.groupBy(found, ({ broken }) => broken.what);

  for (const [, [first]] of kinds) {
    if (first !== undefined) {
      await explain(module, first, values);
    }
  }

  const gaps = found.length > 0 || values.partial ? [] : findGaps(counts, plan.servers);

  if (values.trace) {
    for (const [name, count] of [...counts].toSorted()) {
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
    `\n${plan.stories} stories from seed ${plan.from}, ${events} events, ${seconds} s. Broken: ${found.length}`,
  );
  console.log(`Trace: ${digest}`);

  return found.length + gaps.length > 0 ? exit.failed : exit.ok;
}

export async function runCommand(values: Values): Promise<number> {
  if (values.breaks) {
    return tryBreaks(root);
  }

  const module = await openModule(values.core);

  if (values.replay !== undefined) {
    return replay(module, values.replay, values);
  }

  return values.known ? playKnown(module) : playStories(module, values);
}
