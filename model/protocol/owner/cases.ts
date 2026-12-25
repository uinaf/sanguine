import { caseOf, storyOf } from "../case.ts";
import type { Case } from "../case.ts";
import { ownerModel } from "./model.ts";
import type { Budget, Config, Guard } from "./state.ts";
import { ownerStories } from "./stories.ts";

type Servers = Omit<Config, "budget" | "without">;

const quiet: Budget = { crash: 0, giveBack: 0, trap: 0, stall: 0 };
const faults: Budget = { crash: 2, giveBack: 1, trap: 1, stall: 1 };

const two: Servers = { servers: ["A", "B"], isConnected: true, stops: [] };
const apart: Servers = { ...two, isConnected: false };
const stops: Servers = { ...two, stops: ["A", "B"] };
const stopsApart: Servers = { ...stops, isConnected: false };
const sameName: Servers = { servers: ["A", "A2", "B"], isConnected: true, stops: ["B"] };

const holds = (
  name: string,
  servers: Servers,
  [states, steps]: readonly [states: number, steps: number],
): Case => {
  const model = ownerModel({ ...servers, budget: faults, without: new Set() });

  return caseOf({
    name,
    model,
    guarded: model,
    expected: { tag: "holds", states, steps },
    mustEnd: true,
  });
};

const breaks = (name: string, servers: Servers, guard: Guard): Case => {
  const config: Config = { ...servers, budget: quiet, without: new Set([guard]) };

  return caseOf({
    name,
    model: ownerModel(config),
    guarded: ownerModel({ ...config, without: new Set() }),
    expected: storyOf(ownerStories, name),
    without: [guard],
    mustEnd: true,
  });
};

export const ownerCases: ReadonlyArray<Case> = [
  holds("two servers", two, [2744, 10_908]),
  holds("two servers that do not reach each other", apart, [4622, 18_615]),
  holds("a Stop at each server", stops, [16_376, 75_446]),
  holds("a Stop at each server, and they do not reach each other", stopsApart, [46_936, 224_175]),
  holds("two processes with one name", sameName, [13_560, 70_599]),
  holds(
    "two processes with one name, a Stop at each, and nobody reaches anybody",
    { ...sameName, isConnected: false, stops: ["A", "A2", "B"] },
    [488_258, 2_934_322],
  ),
  breaks("a claim always succeeds", two, "a claim is held while it lives"),
  breaks(
    "a closed address is enough",
    apart,
    "a server that finds no owner waits for a missed renewal",
  ),
  breaks(
    "a server takes back what has its name",
    sameName,
    "a server that restarts waits like any other",
  ),
  breaks(
    "two Stops take the canvas from each other",
    stopsApart,
    "a claim for a Stop is held until the Stop is stored",
  ),
  breaks(
    "a claim for a Stop runs out before the Stop is stored",
    stopsApart,
    "the timer extends a claim for a Stop",
  ),
  breaks(
    "a server that lost its claim takes it back",
    { ...apart, stops: ["B"] },
    "only the owner claims again at once",
  ),
];
