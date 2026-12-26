import { cloudflareServer } from "@sanguine.build/effect/cloudflare";
import { Effect } from "effect";

import { Plan } from "../effect/plan.ts";
import { effectAgent } from "./standing.ts";

const app = cloudflareServer({
  canvases: [Plan],
  agents: [effectAgent],
  person: () => Effect.succeed({ id: "you" }),
});

export const { Canvas } = app;

export { Checker } from "@sanguine.build/cloudflare/checker";

export default { fetch: app.fetch };
