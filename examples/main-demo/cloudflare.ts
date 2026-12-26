import { type Bindings, cloudflareServer } from "@sanguine.build/cloudflare";

import { Plan } from "./plan.ts";
import { planner } from "./planner.ts";

const app = cloudflareServer<Bindings>({
  canvases: [Plan],
  agents: [planner],
  person: () => ({ id: "you" }),
});

export const { Canvas } = app;

export { Checker } from "@sanguine.build/cloudflare/checker";

export default { fetch: app.fetch };
