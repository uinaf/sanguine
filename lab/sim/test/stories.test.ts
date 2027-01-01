import { expect, test } from "vite-plus/test";

import { fixed } from "../src/fixed.ts";
import { newStory } from "../src/generate.ts";
import { play } from "../src/play.ts";
import { shrink } from "../src/shrink.ts";
import {
  canvasesOf,
  fromToken,
  claimTroubles,
  inWords,
  questionTroubles,
  type Story,
  tell,
  toToken,
} from "../src/story.ts";
import { broken } from "../src/verdict.ts";
import { runStory } from "../src/world.ts";
import { module, sim } from "./run.ts";

test("a seed gives the same run again, also in another process", async () => {
  const plan = { from: 15, stories: 8, servers: 2, all: true };
  const { digest } = await play({ module }, plan);

  const { output } = sim(
    ...["--from", "15", "--stories", "8", "--servers", "2"],
    ...["--all", "--quick", "--json", "--partial"],
  );

  expect((await play({ module }, plan)).digest).toBe(digest);
  expect(output).toContain(`"digest":"${digest}"`);

  const [one, other] = [newStory(15, 2), newStory(16, 2)];

  expect((await runStory(other, { module })).digest).not.toBe(
    (await runStory(one, { module })).digest,
  );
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

const twoCanvases: Story = {
  ...{ seed: 1, calm: true, tabs: 3, homes: [1, 2, 2], servers: 1, last: 1, lasts: 4000 },
  steps: [
    { do: "visit", at: 500, server: 1, canvas: 2 },
    { do: "edit", at: 1000, tab: 1, act: "create", card: 1, id: 1 },
    { do: "edit", at: 1000, tab: 2, act: "create", card: 1, id: 2 },
    { do: "edit", at: 2000, tab: 3, act: "delete", card: 1, id: 3 },
  ],
};

test("pages on two canvases share a server, and never see the other canvas", async () => {
  const seen = new Map<number, ReadonlyArray<string>>();
  const counts = new Map<string, number>();

  const { troubles } = await runStory(twoCanvases, {
    ...{ module, counts },
    onLook: ({ tabs }) => {
      for (const [number, tab] of tabs) {
        seen.set(number, [...(tab.page()?.picture().objects.keys() ?? [])]);
      }
    },
  });

  expect(troubles).toEqual([]);
  expect([...seen]).toEqual([
    [1, ["card 1"]],
    [2, []],
    [3, []],
  ]);
  expect(counts.get("two rooms open in one server")).toBeGreaterThan(0);
});

test("a story whose pages are all on canvas 1 is the story without canvases", async () => {
  const story = newStory(7, 1);
  const homes = Array.from({ length: story.tabs }, () => 1);

  expect((await runStory({ ...story, homes }, { module })).digest).toBe(
    (await runStory(story, { module })).digest,
  );
});

test("the generator puts pages on one canvas or on two, and tells it", () => {
  const stories = Array.from({ length: 200 }, (_, seed) => newStory(seed, 1));
  const two = stories.filter(({ homes }) => homes !== undefined);

  const mixesOfThree = [
    ...new Set(
      Array.from({ length: 2000 }, (_, seed) => newStory(seed, 1).homes)
        .filter((homes) => homes?.length === 3)
        .map(String),
    ),
  ].toSorted();

  expect(two.length).toBeGreaterThan(20);
  expect(two.length).toBeLessThan(60);
  expect(two.every(({ homes }) => new Set(homes).size === 2)).toBe(true);
  expect(mixesOfThree).toEqual(["1,1,2", "1,2,1", "1,2,2", "2,1,1", "2,1,2", "2,2,1"]);
  expect(tell(twoCanvases)).toContain('Ann is on "canvas"\n  Bo is on "canvas 2"');
  expect(tell(twoCanvases)).toContain('so it opens "canvas 2"');
});

test("in a quarter of the stories, the question about the claim fails one to three times", () => {
  const faults = Array.from({ length: 2000 }, (_, seed) => newStory(seed, 1)).flatMap(({ steps }) =>
    steps.flatMap((step) =>
      step.do === "journal" && questionTroubles.some((how) => how === step.how) ? [step] : [],
    ),
  );

  const kinds = new Set(faults.map(({ how, times }) => `${how}, ${times} times`));

  expect(faults.length).toBeGreaterThan(400);
  expect(faults.length).toBeLessThan(600);
  expect([...kinds].toSorted()).toEqual([
    ...["question fails, 1 times", "question fails, 2 times", "question fails, 3 times"],
    ...["question unanswered, 1 times", "question unanswered, 2 times"],
    "question unanswered, 3 times",
  ]);
});

test("the host refuses a person whom it removed before the removal is stored", async () => {
  const { troubles } = await runStory(newStory(499_675_268, 1), { module });

  expect(troubles).toEqual([]);
}, 60_000);

test("in three of ten stories, the operator removes a person with the runs", () => {
  const stories = Array.from({ length: 2000 }, (_, seed) => newStory(seed, 2));
  const removing = stories.filter(({ steps }) => steps.some((step) => step.do === "remove"));
  const share = removing.length / stories.length;

  expect(share).toBeGreaterThan(0.25);
  expect(share).toBeLessThan(0.35);
  expect(
    removing.every(({ steps }) =>
      steps
        .filter((step) => step.do === "remove")
        .every((step) => step.do === "remove" && step.endsRuns),
    ),
  ).toBe(true);

  for (const what of ["journal", "kill", "stall", "close", "route", "slow"]) {
    expect(
      removing.some(({ steps }) => steps.some((step) => step.do === what)),
      what,
    ).toBe(true);
  }

  expect(
    inWords({
      do: "remove",
      at: 1000,
      person: 1,
      canvas: 2,
      endsRuns: true,
      server: 1,
      id: 1,
    }),
  ).toBe('the operator removes Ann from "canvas 2" and ends their runs');
});

test("in about two of ten stories with an agent, people hold cards", () => {
  const stories = Array.from({ length: 2000 }, (_, seed) => newStory(seed, 1));
  const withAgent = stories.filter(({ agents = [] }) => agents.some((person) => person > 0));
  const held = withAgent.filter(({ steps }) => steps.some((step) => step.do === "hold"));
  const share = held.length / withAgent.length;

  expect(share).toBeGreaterThan(0.12);
  expect(share).toBeLessThan(0.25);

  for (const what of ["stall", "slow clock"]) {
    const some = held.filter(({ steps }) => steps.some((step) => step.do === what));

    expect(some.length / held.length, what).toBeGreaterThan(0.25);
  }
});

test("in three of ten stories, a server nearly loses its claim or stops while it saves", () => {
  const stories = Array.from({ length: 2000 }, (_, seed) => newStory(seed, 2));

  const still = stories.flatMap(({ steps }) =>
    steps.flatMap((step) => (step.do === "still" ? [step.lasts] : [])),
  );

  const troubles = new Set(
    stories.flatMap(({ steps }) =>
      steps.flatMap((step) =>
        step.do === "journal" && claimTroubles.some((how) => how === step.how) ? [step.how] : [],
      ),
    ),
  );

  expect(still.length).toBeGreaterThan(200);
  expect(still.length).toBeLessThan(340);
  expect(still.filter((ms) => ms > 5000).length, "longer than a claim").toBeGreaterThan(80);
  expect(troubles).toEqual(new Set(claimTroubles));
});

const taken = (lasts: number): Story => ({
  ...{ seed: 1, calm: true, tabs: 2, servers: 2, last: 2, lasts: 30_000 },
  steps: [
    { do: "edit", at: 1000, tab: 1, act: "create", card: 1, id: 1 },
    { do: "still", at: 3000, server: 1, lasts },
    { do: "route", at: 3100, tab: 2, server: 2 },
    { do: "cut", at: 3100, tab: 2, how: "clean" },
    { do: "edit", at: 3200, tab: 1, act: "move", card: 1, id: 2 },
    { do: "edit", at: 9000, tab: 2, act: "create", card: 2, id: 3 },
  ],
});

test("a server that stands still for longer than its claim loses the canvas", async () => {
  const counts = new Map<string, number>();
  const { troubles, lines } = await runStory(taken(8000), { module, counts, keepLines: true });
  const awake = lines.filter((line) => line.includes("line 1") && line.includes("server 1.1 says"));

  expect(troubles).toEqual([]);
  expect(counts.has("a server that stood still lost its canvas")).toBe(true);
  expect(
    awake.map((line) => Number.parseInt(line, 10)).filter((at) => at > 3000 && at < 11_000),
    "it says nothing while it stands still",
  ).toEqual([]);
});

test("while a server stands still, another one opens its canvas from a snapshot, and both edits are saved", async () => {
  const counts = new Map<string, number>();
  const story = taken(8000);

  story.steps.unshift(
    ...[11, 12, 13, 14, 15].map((id): Story["steps"][number] => ({
      ...{ do: "edit", at: 1000 + id * 100, tab: 1, act: "create", card: id - 8, id },
    })),
  );

  expect((await runStory(story, { module, counts })).troubles).toEqual([]);
  expect(counts.get("a canvas opens from a snapshot")).toBe(1);
  expect(counts.has("a server that stood still lost its canvas")).toBe(true);
  expect(counts.has("answer: fenced"), "the old server tries to save when it wakes").toBe(true);
});

test("a second pause makes the first one longer", async () => {
  const story = taken(3000);

  story.steps.push({ do: "still", at: 5000, server: 1, lasts: 6000 });

  const { lines } = await runStory(story, { module, keepLines: true });
  const says = lines.filter((line) => line.includes("server 1.1 says"));

  expect(
    says.map((line) => Number.parseInt(line, 10)).filter((at) => at > 3000 && at < 11_000),
  ).toEqual([]);
});

test("a server that stands still for a moment keeps the canvas", async () => {
  const counts = new Map<string, number>();

  expect((await runStory(taken(1000), { module, counts })).troubles).toEqual([]);
  expect(counts.has("a server that stood still lost its canvas")).toBe(false);
});

async function lateBy(how: (typeof questionTroubles)[number]): Promise<number> {
  const { lines } = await runStory(
    {
      ...{ seed: 1, calm: true, tabs: 1, servers: 1, last: 1, lasts: 12_000 },
      steps: [
        { do: "journal", at: 900, server: 1, how, times: 1 },
        { do: "edit", at: 1000, tab: 1, act: "move", card: 5, id: 1 },
      ],
    },
    { module, keepLines: true },
  );

  const answered = lines.findLast((line) => line.includes("server 1.1: renew"));

  return Number.parseInt(answered ?? "", 10) - 1000;
}

test("a room waits for a question without an answer, and not for one that fails", async () => {
  expect(await lateBy("question fails")).toBeLessThan(1000);
  expect(await lateBy("question unanswered")).toBeGreaterThanOrEqual(5000);
});

test("a canvas that only a stranger opens is a canvas of the story", () => {
  expect(canvasesOf({ ...twoCanvases, homes: undefined })).toEqual(["canvas", "canvas 2"]);
});

const timeOf = ({ at }: Story["steps"][number]): number => at;

const trouble = broken("never ended", "edit 3 of Cem is still open", { tab: 3, about: "edit 3" });

test.each([
  {
    name: "goes on one canvas when it fails there too",
    needs: () => true,
    small: { tabs: 1, canvases: 1 },
  },
  {
    name: "keeps the page of each canvas that it needs",
    needs: (story: Story) => new Set(story.homes).size === 2,
    small: { tabs: 2, canvases: 2 },
  },
  {
    name: "keeps its steps when it goes on one canvas",
    needs: ({ steps }: Story) =>
      String(steps.map(timeOf)) === String(twoCanvases.steps.map(timeOf)),
    small: { tabs: twoCanvases.tabs, canvases: 1 },
  },
])("a smaller story $name", async ({ needs, small }) => {
  const { story } = await shrink(twoCanvases, trouble, async (next) => {
    const cem = next.steps.find((step) => step.do === "edit" && step.id === 3);

    return cem !== undefined && "tab" in cem && needs(next) ? [{ ...trouble, tab: cem.tab }] : [];
  });

  expect({ tabs: story.tabs, canvases: canvasesOf(story).length }).toEqual(small);
  expect(fromToken(toToken(story)).homes).toEqual(story.homes);
});

const twoDevices: Story = {
  ...{ seed: 1, calm: true, tabs: 3, authors: [1, 2, 1], servers: 1, last: 1, lasts: 4000 },
  steps: [
    { do: "edit", at: 1000, tab: 1, act: "create", card: 1, id: 1 },
    { do: "edit", at: 1500, tab: 2, act: "create", card: 2, id: 2 },
    { do: "edit", at: 2000, tab: 3, act: "move", card: 1, id: 3 },
  ],
};

test("an author has two devices, and each one shows the work of the other", async () => {
  const writers = new Map<number, ReadonlyArray<string | undefined>>();
  const counts = new Map<string, number>();

  const { troubles } = await runStory(twoDevices, {
    ...{ module, counts },
    onLook: ({ tabs }) => {
      for (const [number, tab] of tabs) {
        writers.set(
          number,
          [...(tab.page()?.picture().objects.values() ?? [])].flatMap(({ fields }) =>
            fields.map(({ writer }) => writer?.id),
          ),
        );
      }
    },
  });

  expect(troubles).toEqual([]);
  expect([...writers.values()]).toEqual([1, 2, 3].map(() => ["Ann", "Ann", "Bo", "Bo"]));
  expect(counts.get("author stored from two devices")).toBeGreaterThan(0);
  expect(tell(twoDevices).match(/.* is another device of .*/gu)).toEqual([
    "  Cem is another device of Ann",
  ]);
});

test("the generator gives one author in some stories a second device", () => {
  const stories = Array.from({ length: 200 }, (_, seed) => newStory(seed, 1));
  const shared = stories.flatMap(({ authors }) => (authors === undefined ? [] : [authors]));

  expect(shared.length).toBeGreaterThan(20);
  expect(shared.length).toBeLessThan(60);
  expect(shared.every((authors) => new Set(authors).size === authors.length - 1)).toBe(true);
});

test("a story in which each page has its own author is the story without devices", async () => {
  const story = { ...newStory(7, 1), authors: undefined };
  const authors = Array.from({ length: story.tabs }, (_, index) => index + 1);

  expect((await runStory({ ...story, authors }, { module })).digest).toBe(
    (await runStory(story, { module })).digest,
  );
});

test("a smaller story keeps the two devices of an author, also without the first page", async () => {
  const lost = broken("never ended", "edit 3 of Cem is still open", { tab: 3, about: "edit 3" });

  const { story } = await shrink({ ...twoDevices, authors: [1, 2, 2] }, lost, async (next) => {
    const last = next.steps.find((step) => step.do === "edit" && step.id === 3);
    const isShared = new Set(next.authors).size < (next.authors?.length ?? 0);

    return last !== undefined && "tab" in last && isShared ? [{ ...lost, tab: last.tab }] : [];
  });

  expect(story).toMatchObject({ tabs: 2, authors: [1, 1] });
});

test("the second device of an author that lost its first one has an author of its own", async () => {
  const lost = broken("never ended", "edit 2 of Bo is still open", { tab: 2, about: "edit 2" });

  const { story } = await shrink(twoDevices, lost, async (next) => {
    const isWhole = [2, 3].every((id) => next.steps.some((step) => "id" in step && step.id === id));

    return isWhole && next.authors !== undefined ? [{ ...lost, tab: next.tabs - 1 }] : [];
  });

  expect(story).toMatchObject({ tabs: 2, authors: [1, 2] });
});

test("a refusal under an old number counts when the page goes back to that number", async () => {
  const story: Story = {
    ...{ seed: 1_204_442, calm: false, tabs: 2, servers: 1, last: 1, lasts: 33_600 },
    steps: [
      { do: "edit", at: 1000, tab: 2, act: "move", card: 5, id: 23 },
      { do: "cut", at: 1000, tab: 2, how: "half-open" },
      { do: "edit", at: 5000, tab: 2, act: "create", card: 1, id: 1 },
      { do: "edit", at: 6000, tab: 2, act: "move", card: 5, id: 16 },
      { do: "journal", at: 9000, server: 1, how: "stored, answer lost", times: 1 },
      { do: "close", at: 15_000, tab: 2, lasts: 1201, crashes: true, forGood: false },
      { do: "old copy", at: 17_000, tab: 2, lasts: 6322 },
      { do: "edit", at: 17_000, tab: 2, act: "create and delete", card: 5, id: 24 },
    ],
  };

  expect((await runStory(story, { module })).troubles).toEqual([]);
});

test("an original row still matches after a failed retry hides it", async () => {
  const story: Story = {
    ...{ seed: 1_205_637, calm: true, tabs: 1, servers: 1, last: 1, lasts: 15_000 },
    steps: [
      { do: "edit", at: 4000, tab: 1, act: "move", card: 5, id: 22 },
      { do: "full", at: 6000, tab: 1, times: 1, stays: true },
      { do: "decide", at: 6000, tab: 1, how: "send", item: 0, id: 34 },
      { do: "decide", at: 11_000, tab: 1, how: "send", item: 0, id: 35 },
    ],
  };

  expect((await runStory(story, { module })).troubles).toEqual([]);
});

test("a stored edit waits for its lookup before the page says it is saved", async () => {
  const story: Story = {
    ...{ seed: 1_206_179, calm: false, tabs: 4, servers: 1, last: 1, lasts: 19_000 },
    steps: [
      { do: "edit", at: 2000, tab: 1, act: "move", card: 3, id: 9 },
      { do: "edit", at: 3000, tab: 3, act: "move", card: 3, id: 4 },
      { do: "edit", at: 4000, tab: 3, act: "move", card: 1, id: 3 },
      { do: "edit", at: 4000, tab: 4, act: "move", card: 1, id: 7 },
      { do: "edit", at: 4458, tab: 2, act: "move", card: 2, id: 13 },
      { do: "edit", at: 4500, tab: 2, act: "create", card: 1, id: 1 },
      { do: "edit", at: 4500, tab: 3, act: "move", card: 5, id: 14 },
      { do: "edit", at: 5000, tab: 2, act: "move", card: 5, id: 15 },
      { do: "old copy", at: 5000, tab: 2, lasts: 6678 },
      { do: "close", at: 10_000, tab: 2, lasts: 500, crashes: true, forGood: true },
      { do: "slow", at: 10_000, tab: 2, ms: 2384, lasts: 1000 },
    ],
  };

  expect((await runStory(story, { module })).troubles).toEqual([]);
});

test("a refusal under a number that came back counts from its first arrival", async () => {
  const story: Story = {
    ...{ seed: 2_204_842, calm: false, tabs: 1, servers: 1, last: 1, lasts: 20_504 },
    steps: [
      { do: "journal", at: 0, server: 1, how: "stored, answer unknown", times: 1 },
      { do: "silence", at: 100, tab: 1 },
      { do: "journal", at: 1000, server: 1, how: "unavailable", times: 5 },
      { do: "page core", at: 2000, tab: 1 },
      { do: "edit", at: 5000, tab: 1, act: "create", card: 3, id: 11 },
      { do: "edit", at: 6000, tab: 1, act: "set a field twice", card: 2, id: 13 },
      { do: "old copy", at: 9000, tab: 1, lasts: 2827 },
      { do: "edit", at: 9000, tab: 1, act: "create", card: 2, id: 2 },
      { do: "old copy", at: 9000, tab: 1, lasts: 6480 },
    ],
  };

  expect((await runStory(story, { module })).troubles).toEqual([]);
});

test("a token holds the whole story", () => {
  const story = newStory(7, 2);

  expect(fromToken(toToken(story))).toEqual(story);
  expect(fromToken(toToken(twoCanvases))).toEqual(twoCanvases);
  expect(() => fromToken("sim1_nonsense")).toThrow("this token does not hold a story");

  for (const wrong of [{ homes: [1, 2] }, { authors: [1] }]) {
    expect(() => fromToken(toToken({ ...twoCanvases, ...wrong }))).toThrow(
      "this token does not hold a story",
    );
  }

  expect(() => fromToken("tpbt1_abc")).toThrow("a token starts with sim1_");
});
