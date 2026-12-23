import { readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { parseArgs } from "node:util";

import { CouldNotRun, exit, runMain } from "../../tools/exit.ts";
import { newStory } from "./src/generate.ts";
import { shrink } from "./src/shrink.ts";
import { fromToken, type Story, tell, toToken } from "./src/story.ts";
import { runStory } from "./src/world.ts";

const root = join(import.meta.dirname, "../..");
const command = `node ${relative(root, import.meta.filename)}`;

const { values } = parseArgs({
  options: {
    from: { type: "string", default: "1" },
    stories: { type: "string", default: "1000" },
    replay: { type: "string" },
    core: { type: "string", default: join(root, "blood/dist/core.wasm") },
    real: { type: "boolean", default: false },
    trace: { type: "boolean", default: false },
    all: { type: "boolean", default: false },
  },
});

function wholeNumber(name: "from" | "stories"): number {
  const number = Number(values[name]);

  if (!Number.isSafeInteger(number) || number < 1) {
    throw new CouldNotRun(`--${name} needs a whole number from 1`);
  }

  return number;
}

async function openModule(): Promise<WebAssembly.Module> {
  const bytes = await readFile(values.core).catch((cause: unknown) => {
    throw new CouldNotRun(`there is no core at ${values.core}. Run: pnpm verify`, { cause });
  });

  return WebAssembly.compile(bytes);
}

async function replay(module: WebAssembly.Module, story: Story): Promise<number> {
  const { broken, digest, lines } = await runStory(story, {
    ...{ module, real: values.real, keepLines: values.trace },
  });

  console.log(tell(story));

  if (values.trace) {
    console.log(`\n${lines.join("")}`);
  }

  console.log(`\n${broken === undefined ? "Nothing broke." : `${broken.what}: ${broken.why}`}`);
  console.log(`Trace: ${digest}`);

  return broken === undefined ? exit.ok : exit.failed;
}

async function explain(module: WebAssembly.Module, seed: number): Promise<void> {
  const story = newStory(seed);
  const tryStory = async (next: Story) => (await runStory(next, { module })).broken;
  const broken = await tryStory(story);

  if (broken === undefined) {
    throw new CouldNotRun(`seed ${seed} broke once and not again, so the run is not repeatable`);
  }

  const small = await shrink(story, broken, tryStory);

  console.log(`\nSeed ${seed} broke a promise. ${small.broken.what}: ${small.broken.why}`);
  console.log(tell(small.story));
  console.log(`Replay: ${command} --replay ${toToken(small.story)}`);
}

await runMain(async () => {
  const module = await openModule();

  if (values.replay !== undefined) {
    return replay(module, fromToken(values.replay));
  }

  const [from, stories] = [wholeNumber("from"), wholeNumber("stories")];
  const counts = new Map<string, number>();
  const found = new Map<string, Array<number>>();

  for (let seed = from; seed < from + stories; seed += 1) {
    const { broken } = await runStory(newStory(seed), { module, counts, real: values.real });

    if (broken !== undefined) {
      found.set(broken.what, [...(found.get(broken.what) ?? []), seed]);

      if (!values.all) {
        break;
      }
    }
  }

  for (const [what, seeds] of found) {
    console.log(`${what}: ${seeds.length} of ${stories} stories`);
  }

  for (const [seed] of found.values()) {
    if (seed !== undefined) {
      await explain(module, seed);
    }
  }

  console.log(`\nStories: ${stories}, from seed ${from}. Broken promises: ${found.size}`);

  return found.size > 0 ? exit.failed : exit.ok;
});
