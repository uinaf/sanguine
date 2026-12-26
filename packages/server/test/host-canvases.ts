import { defineAgent } from "@sanguine.build/client/agent";

import { Odd, Plan } from "./plan.ts";
import { newMaker, newPlanner, Task, Weeks } from "./planner.ts";

const failing = defineAgent(Weeks, {
  ...{ name: "Failing", task: "Fail" },
  run: async (canvas) => {
    void canvas.edit(Task.create({ title: "kept", week: 1 }));
    void canvas.edit(Task.create({ title: "wrong", week: 54 }));
    throw new Error("the plan is too hard.");
  },
});

const held = defineAgent(Weeks, {
  ...{ name: "Held", task: "Never end" },
  run: () => new Promise<void>(() => {}),
});

/** What each host of `host-suite.ts` runs. */
export const hosted = {
  canvases: [Plan, Odd, Weeks],
  agents: [newMaker(30), newPlanner(50), failing, held],
} as const;
