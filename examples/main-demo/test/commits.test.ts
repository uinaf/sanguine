import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";

import { type Cluster, startCluster } from "../../../packages/journal/test/cluster.ts";
import { tools } from "../../../tools/toolchain.ts";
import { allMoments, countCommits, type Kill, moments, playWithKill, type Story } from "./crash.ts";
import { promiseOnSqlite, type Way, ways } from "./places.ts";

const story: Story = {
  cards: 4,
  changes: [
    { card: 0, week: 20, after: 1 },
    { card: 3, week: 21, after: 1 },
  ],
};

const byAnn = new Set([1, 4, 5, 10]);
const mostMisses = 3;
const limitMs = 120_000;
let cluster: Cluster | undefined;

beforeAll(async () => {
  cluster = await startCluster(tools.postgres);
}, limitMs);

afterAll(() => cluster?.stop());

async function check({ sdk, openPlace }: Way, kill: Kill): Promise<void> {
  let isHit = false;

  for (let miss = 0; !isHit && miss < mostMisses; miss += 1) {
    const verdict = await playWithKill(
      {
        place: await openPlace(cluster ?? expect.fail("Postgres does not run")),
        sdk,
      },
      ...([story, kill] as const),
    );

    expect(verdict.broken).toEqual([]);
    isHit = verdict.isHit;
  }

  expect(isHit, "the kill came at its moment").toBe(true);
}

const at = (position: number, some: typeof moments | typeof allMoments = moments) =>
  some.map((moment) => ({ position, moment, isByAnn: byAnn.has(position) }));

const everyCommit = Array.from({ length: countCommits(story) }, (_, index) => at(index + 1)).flat();

describe.concurrent("Promise on SQLite, a kill at each commit", () => {
  test.for(everyCommit)("$moment commit $position", { timeout: limitMs }, (kill) =>
    check(promiseOnSqlite, kill),
  );
});

const others = ways
  .filter((way) => way !== promiseOnSqlite)
  .flatMap((way) =>
    at(10, way.name.endsWith("Postgres") ? allMoments : moments).map((kill) => ({
      ...{ way, name: way.name },
      ...kill,
    })),
  );

describe.concurrent("the other pairs", () => {
  test.for(others)("$name, $moment the undo", { timeout: limitMs }, ({ way, name: _, ...kill }) =>
    check(way, kill),
  );
});

const short: Story = { cards: 1, changes: [] };

const pastTheEnd = ways.flatMap((way) =>
  [
    ...at(countCommits(short) + 1, way.name.endsWith("Postgres") ? allMoments : moments),
    { position: countCommits(short) + 1, moment: "before" as const, isByAnn: true },
  ].map((kill) => ({ way, name: way.name, ...kill })),
);

describe.concurrent("a story that ends before the commit of its kill", () => {
  test.for(pastTheEnd)(
    "$name, $moment, by Ann: $isByAnn, is no hit and keeps every promise",
    { timeout: limitMs },
    async ({ way: { sdk, openPlace }, name: _, ...kill }) => {
      const place = await openPlace(cluster ?? expect.fail("Postgres does not run"));

      expect(await playWithKill({ place, sdk }, short, kill)).toEqual({ isHit: false, broken: [] });
    },
  );
});
