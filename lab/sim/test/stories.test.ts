import { expect, test } from "vite-plus/test";

import { fixed } from "../src/fixed.ts";
import { newStory } from "../src/generate.ts";
import { play } from "../src/play.ts";
import { fromToken, tell, toToken } from "../src/story.ts";
import { tellTrouble } from "../src/verdict.ts";
import { runStory } from "../src/world.ts";
import { module, sim } from "./run.ts";

test("stories of one server keep every promise", async () => {
  const { found } = await play({ module }, { from: 1, stories: 100, servers: 1 });

  const words = found.map(
    ({ name, story, troubles }) =>
      `${name}: ${troubles.map(tellTrouble).join("\n")}\n${tell(story)}\n${toToken(story)}`,
  );

  expect(found, words.join("\n")).toEqual([]);
}, 60_000);

test("a seed gives the same run again, also in another process", async () => {
  const plan = { from: 40, stories: 20, servers: 1 };
  const { digest } = await play({ module }, plan);

  const { output } = sim("--from", "40", "--stories", "20", "--json", "--partial");

  expect((await play({ module }, plan)).digest).toBe(digest);
  expect(output).toContain(`"digest":"${digest}"`);
  expect((await play({ module }, { ...plan, from: 41 })).digest).not.toBe(digest);
}, 60_000);

test.each([...fixed])("the fakes and the real parts agree: $name", async ({ story }) => {
  const fake = await runStory(story, { module });
  const real = await runStory(story, { module, real: true });

  expect(real.digest).toBe(fake.digest);
});

test("the fakes and the real parts agree in stories from a seed", async () => {
  for (let seed = 500; seed < 520; seed += 1) {
    const story = newStory(seed, 1 + (seed % 2));
    const fake = await runStory(story, { module });
    const real = await runStory(story, { module, real: true });

    expect(real.digest, `seed ${seed}`).toBe(fake.digest);
  }
}, 60_000);

test("somebody who looks at each moment changes nothing", async () => {
  const story = newStory(7, 1);
  const moments: Array<{ at: number; stored: number }> = [];

  const { digest } = await runStory(story, {
    module,
    onLook: ({ at, stored }) => {
      moments.push({ at, stored });
    },
  });

  expect(digest).toBe((await runStory(story, { module })).digest);
  expect(moments.at(-1)?.stored).toBeGreaterThan(0);
  expect(moments.map(({ at }) => at)).toEqual(
    moments.map(({ at }) => at).toSorted((one, other) => one - other),
  );
});

test("a token holds the whole story", () => {
  const story = newStory(7, 2);

  expect(fromToken(toToken(story))).toEqual(story);
  expect(() => fromToken("sim1_nonsense")).toThrow("this token does not hold a story");
  expect(() => fromToken("tpbt1_abc")).toThrow("a token starts with sim1_");
});
