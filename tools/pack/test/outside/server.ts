import { setTimeout as sleep } from "node:timers/promises";

import { defineAgent } from "@sanguine.build/client/agent";
import { startLocalServer } from "@sanguine.build/server";

import { moveLater, Plan, Task } from "./plan.ts";

const planner = defineAgent(Plan, {
  name: "Planner",
  task: "Move every task one week later",
  run: async (canvas, stopped) => {
    for (const task of canvas.list(Task)) {
      await canvas.edit(moveLater([task]));
      await sleep(100, undefined, { signal: stopped });
    }
  },
});

await startLocalServer({
  canvases: [Plan],
  agents: [planner],
  port: Number(process.env["PORT"] ?? 4000),
});
