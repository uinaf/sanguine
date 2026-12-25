import { setTimeout as sleep } from "node:timers/promises";

import { defineAgent } from "@sanguine.build/client/agent";

import { startLocalServer } from "../src/start.ts";
import { newMaker, newPlanner, Weeks } from "./planner.ts";

const [port] = process.argv.slice(2);

const stubborn = defineAgent(Weeks, {
  name: "Stubborn",
  task: "Go on for ever",
  run: async () => {
    for (;;) {
      await sleep(50);
    }
  },
});

await startLocalServer({
  canvases: [Weeks],
  agents: [newMaker(30), newPlanner(50), stubborn],
  port: Number(port),
});
