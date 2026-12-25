import { parseArgs } from "node:util";

import { startCluster } from "../../../packages/journal/test/cluster.ts";
import { CouldNotRun, runMain } from "../../../tools/exit.ts";
import { tools } from "../../../tools/toolchain.ts";
import { allMoments, countCommits, type Kill, playWithKill, type Story } from "./crash.ts";
import { type Name, names, setUp } from "./setups.ts";

const usage = `node examples/main-demo/test/seeds.ts [options]

  --stories <n>  stories to play on each pair of SDK and storage. 200 when not given
  --from <n>     first seed. The number of the day times 1,000 when not given, so each day has new ones
  --pair <name>  only this one: ${names.join(", ")}`;

const atOnce = 4;
const broken = 20;

function numbersOf(seed: number) {
  let state = seed >>> 0;

  return (from: number, to: number): number => {
    state = (state + 0x6d_2b_79_f5) >>> 0;

    let mixed = Math.imul(state ^ (state >>> 15), state | 1);

    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);

    return from + (((mixed ^ (mixed >>> 14)) >>> 0) % (to - from + 1));
  };
}

function storyOf(seed: number): { readonly story: Story; readonly kill: Kill } {
  const pick = numbersOf(seed);
  const cards = pick(1, 8);

  const story = {
    cards,
    changes: Array.from({ length: pick(0, 4) }, (_, index) => ({
      ...{ card: pick(0, cards - 1), week: 20 + index, after: pick(0, cards + 2) },
    })),
  };

  return {
    story,
    kill: {
      ...{ position: pick(1, countCommits(story)), isByAnn: pick(0, 1) === 1 },
      moment: allMoments[pick(0, allMoments.length - 1)] ?? "during",
    },
  };
}

function readCount(name: string, text: string): number {
  if (!/^\d{1,9}$/u.test(text)) {
    throw new CouldNotRun(`--${name} needs a whole number\n\n${usage}`);
  }

  return Number(text);
}

await runMain(async () => {
  const today = Math.floor(Date.now() / 86_400_000) * 1000;

  const { values } = parseArgs({
    options: {
      stories: { type: "string", default: "200" },
      from: { type: "string", default: String(today) },
      pair: { type: "string" },
    },
  });

  const stories = readCount("stories", values.stories);
  const from = readCount("from", values.from);
  const chosen = names.filter((name) => values.pair === undefined || name === values.pair);

  if (chosen.length === 0 || stories === 0) {
    throw new CouldNotRun(`there is nothing to play\n\n${usage}`);
  }

  const cluster = await startCluster(tools.postgres);
  const tally = new Map<Name, { hits: number; played: number }>();
  let failures = 0;

  const waiting = chosen.flatMap((name) =>
    Array.from({ length: stories }, (_, index) => ({ name, seed: from + index })),
  );

  async function playAll(): Promise<void> {
    for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
      const { name, seed } = next;
      const { story, kill } = storyOf(seed);
      const count = tally.get(name) ?? { hits: 0, played: 0 };

      tally.set(name, count);

      const verdict = await playWithKill(await setUp(name, cluster), story, kill).catch(
        (error: unknown) => ({ isHit: false, broken: [String(error)] }),
      );

      count.played += 1;
      count.hits += verdict.isHit ? 1 : 0;

      if (verdict.broken.length > 0) {
        failures += 1;
        process.stdout.write(
          `${[
            `${name}, seed ${seed}, ${kill.moment} commit ${kill.position} of ${countCommits(story)}:`,
            ...verdict.broken,
            `Again: node examples/main-demo/test/seeds.ts --stories 1 --from ${seed} --pair "${name}"`,
          ].join("\n  ")}\n`,
        );
      }
    }
  }

  try {
    await Promise.all(Array.from({ length: atOnce }, playAll));
  } finally {
    await cluster.stop();
  }

  for (const [name, { hits, played }] of tally) {
    process.stdout.write(
      `${name}: ${played} stories from seed ${from}, ${hits} killed exactly at their commit\n`,
    );
  }

  process.stdout.write(failures === 0 ? "Every promise was kept.\n" : `${failures} failed.\n`);

  return failures === 0 ? 0 : broken;
});
