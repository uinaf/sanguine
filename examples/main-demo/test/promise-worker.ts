import { type Bindings, cloudflareServer } from "@sanguine.build/cloudflare";

import { Plan } from "../plan.ts";
import { promiseAgent } from "./standing.ts";

const app = cloudflareServer<Bindings>({
  canvases: [Plan],
  agents: [promiseAgent],
  person: () => ({ id: "you" }),
});

export const { Canvas } = app;

export { Checker } from "@sanguine.build/cloudflare/checker";

export default { fetch: app.fetch };
