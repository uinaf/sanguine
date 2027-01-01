import { expect, test } from "vite-plus/test";

import { type Story, toToken } from "../src/story.ts";
import { runStory } from "../src/world.ts";
import { module } from "./run.ts";

test.each(["before the commit", "during the commit", "after the commit"] as const)(
  "one undo survives two clicks and a kill %s",
  async (when) => {
    const story: Story = {
      ...{ seed: 2, calm: true, tabs: 3, servers: 1, last: 1, lasts: 25_000 },
      agents: [0, 1, 0],
      steps: [
        { do: "edit", at: 1000, tab: 1, act: "create", card: 1, id: 1 },
        { do: "run", at: 1500, tab: 2, how: "start", of: 2, id: 2 },
        { do: "edit", at: 2000, tab: 2, act: "move", card: 1, id: 3 },
        { do: "edit", at: 2500, tab: 1, act: "move", card: 1, id: 4 },
        { do: "kill", at: 2900, server: 1, when, down: 1000, vanishes: false, gently: false },
        { do: "run", at: 3000, tab: 1, how: "undo", of: 2, id: 5 },
        { do: "run", at: 3500, tab: 3, how: "undo", of: 2, id: 6 },
      ],
    };

    const counts = new Map<string, number>();
    let head = 0;
    let secondClick: { at: number; stored: number } | undefined;
    let positions: Array<number> = [];

    const { troubles } = await runStory(story, {
      module,
      counts,
      onLook: ({ at, stored, tabs }) => {
        if (counts.get("asked to undo a run") === 2) {
          secondClick ??= { at, stored };
        }

        positions = [...tabs.values()].map((tab) => tab.page()?.confirmed().position ?? 0);
        head = stored;
      },
    });

    const replay = `node lab/sim/main.ts --replay ${toToken(story)} --trace`;

    expect(troubles, replay).toEqual([]);
    expect(counts.get(`killed ${when}`), replay).toBe(1);
    expect(counts.get("asked to undo a run"), replay).toBe(2);
    expect(secondClick, replay).toEqual({ at: 3500, stored: when === "before the commit" ? 4 : 5 });
    expect(head, replay).toBe(5);
    expect(positions, replay).toEqual([5, 5, 5]);
  },
);

test.each<[string, Story]>([
  [
    "says a blocked point once after another person changes the order",
    {
      ...{ seed: 50_464, calm: true, tabs: 4, servers: 1, last: 1, lasts: 3001 },
      agents: [0, 0, 0, 1],
      steps: [
        { do: "edit", at: 1000, tab: 3, act: "create", card: 4, id: 4 },
        { do: "run", at: 1000, tab: 4, how: "start", of: 4, id: 8 },
        { do: "edit", at: 1400, tab: 4, act: "take out of a group", card: 4, id: 10 },
        { do: "edit", at: 1500, tab: 1, act: "change the order", card: 4, id: 17 },
        { do: "edit", at: 2000, tab: 4, act: "delete a group", card: 4, id: 12 },
        { do: "run", at: 3000, tab: 2, how: "undo", of: 4, id: 25 },
      ],
    },
  ],
  [
    "says blocked, and not held, for a move that could not go back anyway",
    {
      ...{ seed: 1_100_250, calm: true, tabs: 3, servers: 1, last: 1, lasts: 4001 },
      agents: [0, 0, 1],
      steps: [
        { do: "edit", at: 400, tab: 2, act: "create", card: 3, id: 3 },
        { do: "edit", at: 500, tab: 2, act: "create", card: 4, id: 4 },
        { do: "run", at: 800, tab: 3, how: "start", of: 3, id: 5 },
        { do: "edit", at: 1000, tab: 3, act: "move from anywhere", card: 4, id: 7 },
        { do: "edit", at: 1100, tab: 2, act: "drag", card: 4, id: 21 },
        { do: "edit", at: 1400, tab: 3, act: "drag", card: 4, id: 11 },
        { do: "hold", at: 3000, tab: 1, cards: [3], lasts: 1294, id: 26 },
        { do: "run", at: 4000, tab: 1, how: "undo", of: 3, id: 27 },
      ],
    },
  ],
  [
    "gives the first end key to a card that comes back into an empty parent",
    {
      ...{ seed: 1_150_248, calm: true, tabs: 3, servers: 2, last: 1, lasts: 5001 },
      agents: [0, 0, 1],
      steps: [
        { do: "edit", at: 100, tab: 2, act: "create", card: 1, id: 1 },
        { do: "edit", at: 200, tab: 2, act: "create", card: 2, id: 2 },
        { do: "edit", at: 1000, tab: 2, act: "create", card: 7, id: 7 },
        { do: "edit", at: 1000, tab: 2, act: "create", card: 6, id: 6 },
        { do: "run", at: 1000, tab: 3, how: "start", of: 3, id: 8 },
        { do: "edit", at: 1000, tab: 2, act: "swap with its group", card: 1, id: 24 },
        { do: "edit", at: 1400, tab: 3, act: "put into a group", card: 6, id: 11 },
        { do: "edit", at: 2000, tab: 2, act: "put into a group", card: 2, id: 22 },
        { do: "edit", at: 2300, tab: 3, act: "delete a group", card: 1, id: 18 },
        { do: "edit", at: 3000, tab: 1, act: "delete a group", card: 6, id: 27 },
        { do: "run", at: 5000, tab: 1, how: "undo", of: 3, id: 33 },
      ],
    },
  ],
])("an undo %s", async (_, story) => {
  const { troubles } = await runStory(story, { module });

  expect(troubles, `node lab/sim/main.ts --replay ${toToken(story)}`).toEqual([]);
});
