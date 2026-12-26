import { cloudflareServer } from "@sanguine.build/effect/cloudflare";
import { Effect } from "effect";

import { Plan } from "./plan.ts";
import { planner } from "./planner.ts";

const app = cloudflareServer({
  canvases: [Plan],
  agents: [planner],
  person: () => Effect.succeed({ id: "you" }),
});

export const { Canvas } = app;

export { Checker } from "@sanguine.build/cloudflare/checker";

export default { fetch: app.fetch };
