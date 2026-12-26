import { startLocalServer } from "@sanguine.build/server";
import { parse } from "valibot";

import { agentsOf, Board } from "./board.ts";
import { HostGiven } from "./told.ts";
import { ownersOf, personName } from "./load.ts";

const { plan, port } = parse(HostGiven, JSON.parse(process.argv[2] ?? "{}"));

const [first = { name: personName(0) }, ...others] = Array.from(
  { length: plan.people },
  (_, at) => ({ name: personName(at) }),
);

if (plan.fault === "drop" || plan.fault === "refuse") {
  const { plant } = await import("./fault.ts");

  plant(plan.fault, plan.timed);
}

await startLocalServer({
  canvases: [Board],
  agents: plan.agentsAre === "inside" ? agentsOf(ownersOf(plan).length, plan) : [],
  ...{ people: [first, ...others], port, file: "canvas.db" },
});
