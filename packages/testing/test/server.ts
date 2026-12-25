import { defineAgent } from "@sanguine.build/client/agent";
import { startLocalServer } from "@sanguine.build/server";

import { Plan } from "./plan.ts";

const sleeper = defineAgent(Plan, {
  name: "Sleeper",
  task: "Wait for a Ctrl+C",
  run: (_, stopped) =>
    new Promise<void>((resolve) => {
      stopped.addEventListener("abort", () => {
        resolve();
      });
    }),
});

await startLocalServer({
  canvases: [Plan],
  agents: [sleeper],
  people: process.env["ONLY"]
    ? [{ name: process.env["ONLY"] }]
    : [{ name: "Ada" }, { name: "Ben" }],
  port: Number(process.env["PORT"]),
});
