import { type Bindings, cloudflareServer } from "@sanguine.build/cloudflare";
import { parse } from "valibot";

import { agentsOf, Board } from "./board.ts";
import { ownersOf } from "./load.ts";
import { HostGiven } from "./told.ts";

const { plan } = parse(HostGiven, JSON.parse(process.env["SANGUINE_CROWD"] ?? "{}"));

const app = cloudflareServer<Bindings>({
  canvases: [Board],
  agents: plan.agentsAre === "inside" ? agentsOf(ownersOf(plan).length, plan) : [],
  person: (request) => {
    const id = request.headers.get("x-person");

    return id === null ? null : { id };
  },
});

export const { Canvas } = app;

export { Checker } from "@sanguine.build/cloudflare/checker";

export default { fetch: app.fetch };
