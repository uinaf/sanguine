import { defineAgent } from "@sanguine.build/client/agent";

import { Task, Weeks } from "../../server/test/planner.ts";
import { type Bindings, cloudflareServer } from "../src/server.ts";

const writer = defineAgent(Weeks, {
  ...{ name: "Writer", task: "Write until somebody stops it" },
  run: async (canvas, stopped) => {
    const name = crypto.randomUUID();

    for (let at = 1; !stopped.aborted; at += 1) {
      const title = `${name} ${at}`;
      const { status } = await canvas.edit(Task.create({ title, week: 1 }));

      if (status === "saved") {
        // oxlint-disable-next-line no-console -- The test reads what this agent knows to be saved.
        console.log(`saved <${title}>`);
      }
    }
  },
});

const app = cloudflareServer<Bindings>({
  ...{ canvases: [Weeks], agents: [writer] },
  person: () => ({ id: "you" }),
});

export const { Canvas } = app;

export { Checker } from "../src/checker.ts";

export default { fetch: app.fetch };
