import { parseArgs } from "node:util";

import { Random } from "../../../model/src/random.ts";
import { startCluster } from "../../../packages/journal/test/cluster.ts";
import { CouldNotRun, exit, runMain } from "../../../tools/exit.ts";
import useRunFolder from "../../../tools/run-folder.ts";
import { tools } from "../../../tools/toolchain.ts";
import { allMoments, countCommits, type Kill, playWithKill, type Story } from "./crash.ts";
import { type Way, ways } from "./places.ts";

const usage = `node examples/main-demo/test/seeds.ts [options]

  --stories <n>  stories to play on each pair of SDK and storage. 200 when not given
  --from <n>     first seed. The number of the day times 1,000 when not given, so each day has new ones
  --pair <name>  only this one: ${ways.map(({ name }) => name).join(", ")}`;

const atOnce = 4;
const fewestHitsPercent = 80;

function storyOf(seed: number): { readonly story: Story; readonly kill: Kill } {
  const random = new Random(seed);
  const cards = random.between(1, 8);

  const story = {
    cards,
    changes: Array.from({ length: random.between(0, 4) }, (_, index) => ({
      ...{
        card: random.between(0, cards - 1),
        week: 20 + index,
        after: random.between(0, cards + 2),
      },
    })),
  };

  return {
    story,
    kill: {
      ...{ position: random.between(1, countCommits(story)), isByAnn: random.chance(50) },
      moment: random.pick(allMoments),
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
  useRunFolder();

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
  const chosen = ways.filter(({ name }) => values.pair === undefined || name === values.pair);

  if (chosen.length === 0 || stories === 0) {
    throw new CouldNotRun(`there is nothing to play\n\n${usage}`);
  }

  const cluster = await startCluster(tools.postgres);
  const tally = new Map<Way, { hits: number; played: number }>();
  let failures = 0;

  const waiting = chosen.flatMap((way) =>
    Array.from({ length: stories }, (_, index) => ({ way, seed: from + index })),
  );

  async function playAll(): Promise<void> {
    for (let next = waiting.shift(); next !== undefined; next = waiting.shift()) {
      const { way, seed } = next;
      const { story, kill } = storyOf(seed);
      const count = tally.get(way) ?? { hits: 0, played: 0 };

      tally.set(way, count);

      const verdict = await way
        .openPlace(cluster)
        .then((place) => playWithKill({ place, program: way.sdk.bare }, story, kill))
        .catch((error: unknown) => ({ isHit: false, broken: [String(error)] }));

      count.played += 1;
      count.hits += verdict.isHit ? 1 : 0;

      if (verdict.broken.length > 0) {
        failures += 1;
        process.stdout.write(
          `${[
            `${way.name}, seed ${seed}, ${kill.moment} commit ${kill.position} of ${countCommits(story)}:`,
            ...verdict.broken,
            `Again: node examples/main-demo/test/seeds.ts --stories 1 --from ${seed} --pair "${way.name}"`,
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

  for (const [{ name }, { hits, played }] of tally) {
    process.stdout.write(
      `${name}: ${played} stories from seed ${from}, ${hits} killed exactly at their commit\n`,
    );
  }

  if (failures > 0) {
    process.stdout.write(`${failures} failed.\n`);

    return exit.promiseBroken;
  }

  const missed = [...tally].flatMap(([{ name }, { hits, played }]) =>
    hits * 100 < played * fewestHitsPercent ? [name] : [],
  );

  if (missed.length > 0) {
    throw new CouldNotRun(
      `fewer than ${fewestHitsPercent} of 100 kills came at their commit, so this proves too little: ${missed.join(", ")}`,
    );
  }

  process.stdout.write("Every promise was kept.\n");

  return exit.ok;
});
