import { expect, test } from "vite-plus/test";

import { openNetwork } from "../src/network.ts";
import { heldStories } from "../src/fixed.ts";
import { shrink } from "../src/shrink.ts";
import { newRun } from "../src/stage.ts";
import { fromToken, type Step, type Story, tell, toToken } from "../src/story.ts";
import { broken } from "../src/verdict.ts";
import { memoryWires } from "../src/wire.ts";
import { runStory } from "../src/world.ts";
import { module } from "./run.ts";

const storyOf = (...steps: ReadonlyArray<Step>): Story => ({
  ...{ seed: 1, calm: true, tabs: 2, servers: 1, last: 1, lasts: 20_000 },
  steps: [{ do: "edit", at: 1000, tab: 1, act: "create", card: 1, id: 1 }, ...steps],
});

const inHand: Step = { do: "hold", at: 2000, tab: 1, cards: [1, 2], lasts: 9000, id: 2 };

const move = (at: number, id: number): Step => ({
  ...{ do: "edit", at, tab: 1, act: "move", card: 1, id },
});

const stall = (at: number, way: "up" | "down" | "both", lasts: number): Step => ({
  ...{ do: "stall", at, tab: 1, way, lasts },
});

async function play(story: Story) {
  const counts = new Map<string, number>();
  const storedAt: Array<number> = [];
  const knownAt: Array<number> = [];

  const { troubles, digest } = await runStory(story, {
    ...{ module, counts },
    onLook: ({ at, stored, tabs }) => {
      while (storedAt.length < stored) {
        storedAt.push(at);
      }

      const known = tabs.get(1)?.page()?.confirmed().position ?? 0;

      while (knownAt.length < known) {
        knownAt.push(at);
      }
    },
  });

  return { counts, storedAt, knownAt, troubles, digest };
}

test("a person holds a card, moves it and lets go", async () => {
  const { counts, storedAt, troubles } = await play(storyOf(inHand));

  expect(troubles).toEqual([]);
  expect(counts.get("let go of a granted hold")).toBe(1);
  expect(storedAt).toHaveLength(2);
  expect(storedAt[1]).toBeGreaterThanOrEqual(11_000);
  expect(storedAt[1]).toBeLessThan(11_500);
});

test("a hold is not granted when no question gets through before the end", async () => {
  const { counts, troubles } = await play(storyOf(stall(1900, "up", 9500), inHand));

  expect(troubles).toEqual([]);
  expect(counts.get("let go without a grant")).toBe(1);
  expect(counts.has("let go of a granted hold")).toBe(false);
});

test("a page that dies with a card in the hand makes no edit", async () => {
  const { counts, storedAt, troubles } = await play(
    storyOf(inHand, { do: "close", at: 5000, tab: 1, lasts: 100, crashes: true, forGood: false }),
  );

  expect(troubles).toEqual([]);
  expect(counts.get("page died with a card in the hand")).toBe(1);
  expect(storedAt).toHaveLength(1);
});

test("no edit of a page is stored while its way up stalls", async () => {
  const { counts, storedAt, troubles } = await play(
    storyOf(move(2000, 2), stall(2001, "up", 3000), move(2100, 3), move(3000, 4)),
  );

  expect(troubles).toEqual([]);
  expect(storedAt).toHaveLength(4);
  expect(storedAt[1]).toBeGreaterThanOrEqual(5001);
  expect(storedAt[3]).toBeLessThan(5500);
  expect(counts.get("message stalled up")).toBeGreaterThan(0);
  expect(counts.has("message stalled down")).toBe(false);
});

test("a page hears nothing while its way down stalls, and the server hears the page", async () => {
  const { counts, storedAt, knownAt, troubles } = await play(
    storyOf(stall(2000, "down", 3000), move(2100, 2)),
  );

  expect(troubles).toEqual([]);
  expect(storedAt[1]).toBeLessThan(2500);
  expect(knownAt[1]).toBeGreaterThanOrEqual(5000);
  expect(knownAt[1]).toBeLessThan(5500);
  expect(counts.has("message stalled up")).toBe(false);
});

test("a second stall makes the first one longer", async () => {
  const { storedAt } = await play(
    storyOf(stall(2000, "both", 2000), move(2100, 2), stall(3000, "both", 3000)),
  );

  expect(storedAt[1]).toBeGreaterThanOrEqual(6000);
  expect(storedAt[1]).toBeLessThan(6500);
});

test("the fakes and the real parts agree about a hold and a stall", async () => {
  const story = storyOf(stall(4000, "up", 3000), stall(10_900, "both", 2000), inHand);
  const sorted = { ...story, steps: story.steps.toSorted((one, other) => one.at - other.at) };
  const fake = await runStory(sorted, { module });

  expect((await runStory(sorted, { module, real: true })).digest).toBe(fake.digest);
  expect(fake.troubles).toEqual([]);
});

test.each([
  ["stalled", "refused with the names of who holds"],
  ["takenOver", "a connection ended with a hold"],
  ["countedSlowly", "clock of a page too slow"],
  ["undone", "undo left a held card"],
  ["grabbedMeanwhile", "asked to undo a run"],
  ["alwaysAnAgent", "let go of a granted hold"],
  ["toldLate", "message stalled down"],
  ["releasedEarly", "refused for a hold that waited for an edit"],
] as const)("the story %s does what it is for: %s", async (name, what) => {
  const { counts, troubles } = await play(heldStories[name]);

  expect(troubles).toEqual([]);
  expect(counts.get(what)).toBeGreaterThan(0);
  expect(counts.get("got a hold after the bad day")).toBe(1);
});

type Seen = {
  ends: number;
  readonly got: Array<{ at: number; byte: number | undefined }>;
  readonly run: () => Promise<void>;
  readonly say: (byte: number) => void;
  readonly network: ReturnType<typeof openNetwork>;
};

const seedWithLastWords = 3;

async function connect(client: number, seed = 1): Promise<Seen> {
  const run = newRun({ ...storyOf(), seed }, new Map(), { keepLines: false, isLenient: false });

  const network = openNetwork(run.stage, memoryWires(), {
    ...{ left: () => {}, leavesPage: () => {}, arrives: () => {}, isTold: () => {} },
    ends: () => {
      seen.ends += 1;
    },
  });

  const seen: Seen = {
    ...{ ends: 0, got: [], network },
    say: (byte) => {
      socket.send(new Uint8Array([byte]));
    },
    run: async () => {
      let hasMore = true;

      while (hasMore) {
        hasMore = await run.step();
      }
    },
  };

  const socket = network.dial(
    { tab: 1, client, sender: { id: "Ann" }, process: { name: "Ann.1", isAlive: true } },
    {
      process: { name: "server 1.1", isAlive: true },
      accepts: () => true,
      join: () => ({
        receive: (bytes) => {
          seen.got.push({ at: run.stage.now(), byte: bytes[0] });
        },
        leave: () => {},
      }),
    },
    { opened: () => {}, received: () => {}, answered: () => {}, closed: () => {} },
  );

  await seen.run();

  return seen;
}

test("after a stall, everything arrives in its order, also what was on its way", async () => {
  const seen = await connect(1);

  seen.say(1);
  seen.say(2);
  seen.network.stall(1, "up", 1000);
  seen.say(3);
  seen.network.stall(1, "up", 2000);
  seen.say(4);
  await seen.run();
  expect(seen.got.map(({ byte }) => byte)).toEqual([1, 2, 3, 4]);

  const [first] = seen.got;

  expect(new Set(seen.got.map(({ at }) => at)).size, "all at once").toBe(1);
  seen.say(5);
  await seen.run();
  expect((seen.got[4]?.at ?? 0) - (first?.at ?? 0), "the stall is over").toBeLessThan(1000);
});

test("a shorter stall does not end a longer one", async () => {
  const seen = await connect(1);

  seen.network.stall(1, "up", 9000);
  seen.network.stall(1, "up", 100);
  seen.say(1);
  await seen.run();
  expect(seen.got[0]?.at).toBeGreaterThanOrEqual(9000);
});

test.each(["before", "after"] as const)(
  "a stall %s a late cut loses nothing that was sent",
  async (when) => {
    const seen = await connect(1);

    seen.say(1);

    if (when === "after") {
      seen.network.cut(1, "late");
    }

    seen.network.stall(1, "up", 9000);

    if (when === "before") {
      seen.network.cut(1, "late");
    }

    await seen.run();
    expect(seen.got).toHaveLength(1);
    expect(seen.ends).toBe(1);
  },
);

test("a stall after a page has gone loses nothing that it sent", async () => {
  const seen = await connect(1, seedWithLastWords);

  seen.say(1);
  seen.network.loseTab(1, false);
  seen.network.stall(1, "up", 9000);
  await seen.run();
  expect(seen.got).toHaveLength(1);
});

test("the day after the bad day has no stalls", async () => {
  const seen = await connect(1);

  seen.network.heal();
  seen.network.stall(1, "both", 60_000);
  seen.say(1);
  await seen.run();
  expect(seen.got[0]?.at).toBeLessThan(1000);
});

test.each(["clean", "late"] as const)("a %s cut ends a connection once", async (how) => {
  const seen = await connect(1);

  expect(seen.ends).toBe(0);
  seen.network.cut(1, how);
  await seen.run();
  expect(seen.ends).toBe(1);
});

test("a dead connection has not ended before somebody knows it", async () => {
  const seen = await connect(1);

  seen.network.cut(1, "half-open");
  await seen.run();
  expect(seen.ends).toBe(0);
  seen.network.loseTab(1, true);
  expect(seen.ends).toBe(1);
});

test("the connection of a closed tab ends no hold of the page", async () => {
  const seen = await connect(2);

  seen.network.cut(1, "clean");
  await seen.run();
  expect(seen.ends).toBe(0);
});

test("a story with a hold and a stall is told, kept in a token and made smaller", async () => {
  const story = storyOf(inHand, stall(3000, "both", 1500));

  expect(tell(story)).toContain(
    "2.000 s  Ann takes card 1 and card 2 in the hand for 9 s, moves card 1 as edit 2 and lets go",
  );
  expect(tell(story)).toContain(
    "3.000 s  nothing gets from or to Ann for 1.5 s, and then everything in its order",
  );
  expect(fromToken(toToken(story))).toEqual(story);

  const trouble = broken("never ended", "edit 2 of Ann is still open", { tab: 1, about: "edit 2" });

  const small = await shrink(story, trouble, async ({ steps }) =>
    steps.some((step) => step.do === "hold") && steps.some((step) => step.do === "stall")
      ? [trouble]
      : [],
  );

  expect(small.story.steps).toEqual([{ ...inHand, cards: [1] }, { ...stall(3000, "up", 1500) }]);
});
