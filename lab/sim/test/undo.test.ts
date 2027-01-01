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

test("an undo says a blocked point once after another person changes the order", async () => {
  const story: Story = {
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
  };

  const { troubles } = await runStory(story, { module });

  expect(troubles, `node lab/sim/main.ts --replay ${toToken(story)}`).toEqual([]);
});
