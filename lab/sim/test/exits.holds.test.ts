import { join } from "node:path";

import { expect, test } from "vite-plus/test";

import { heldStories } from "../src/fixed.ts";
import { toToken } from "../src/story.ts";
import { breaks, plants, sim } from "./run.ts";

const holding = (file: string, story: keyof typeof heldStories) => [
  ...["--break", file, "--quick", "--replay", toToken(heldStories[story])],
];

test.each([
  {
    name: "the core gets an extra hold even when it changes no answer",
    code: 20,
    args: holding(join(plants, "a-group-adds-a-hold.patch"), "stalled"),
    says: "Broken promise a-hand-keeps-its-card: wrong holds at group opening",
  },
  {
    name: "an agent changes a card that a person holds",
    code: 20,
    args: holding(join(breaks, "an-agent-takes-a-held-card.patch"), "stalled"),
    says: "Broken promise a-hand-keeps-its-card: changed a card in a hand",
  },
  {
    name: "an agent does not wait after a takeover",
    code: 20,
    args: holding(join(breaks, "an-agent-does-not-wait-after-a-takeover.patch"), "takenOver"),
    says: "Broken promise a-hand-keeps-its-card: changed a card in a hand",
  },
  {
    name: "a server gives a canvas back as free while a page counts on a hold",
    code: 20,
    args: holding(join(breaks, "a-canvas-with-a-hold-is-given-back-as-free.patch"), "takenOver"),
    says: "Broken promise a-hand-keeps-its-card: changed a card in a hand",
  },
  {
    name: "a page with a slow clock counts too long",
    code: 20,
    args: holding(
      join(breaks, "a-page-with-a-slow-clock-believes-too-long.patch"),
      "countedSlowly",
    ),
    says: "Broken promise a-hand-keeps-its-card: changed a card in a hand",
  },
  {
    name: "a hold begins while an undo is being stored",
    code: 20,
    args: holding(join(plants, "a-hold-begins-beside-an-open-undo.patch"), "grabbedMeanwhile"),
    says: "Broken promise a-hand-keeps-its-card: changed a card in a hand",
  },
  {
    name: "a hold waits for ever",
    code: 20,
    args: holding(join(plants, "a-hold-waits-for-ever.patch"), "stalled"),
    says: "Broken promise a-hand-keeps-its-card: a hold waited too long",
  },
  {
    name: "an agent goes before a person who waits for a hold",
    code: 20,
    args: holding(join(plants, "an-agent-goes-before-a-waiting-hold.patch"), "alwaysAnAgent"),
    says: "Broken promise a-hand-keeps-its-card: a hold waited too long",
  },
  {
    name: "a hold never ends",
    code: 20,
    args: holding(join(plants, "a-hold-never-ends.patch"), "stalled"),
    says: "Broken promise every-edit-ends: refused a good edit",
  },
])(
  "$name: $code",
  ({ code, args, says }) => {
    const { code: seen, output } = sim(...args);

    expect(output).toContain(says);
    expect(seen).toBe(code);
  },
  60_000,
);
