import { CoreTrapped } from "@sanguine.build/core";
import { LaterReason, ReconnectReason } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { secret, signByHand } from "../../access/test/by-hand.ts";
import { decodeCoreInput } from "../../core/gen/core.ts";
import { create, edit, newCore, readEdits, set } from "../../core/test/words.ts";
import { settledIn } from "@sanguine.build/core";
import { endAccess } from "../src/out.ts";
import type { Host } from "../src/rooms.ts";
import {
  eventually,
  hears,
  joined,
  named,
  newTab,
  settle,
  type Tab,
  type World,
} from "./harness.ts";
import { fills, isChecked, messagesIn, openWith } from "./with-snapshots.ts";

const move = (number: number) => edit(`A${number}/x`, "ann", [set("card", "x", number)]);

async function broken(
  bad: number | "once" | "once at A4",
  hasSnapshot = false,
  more: ReadonlyArray<number> = [],
  changed: Partial<Host> = {},
) {
  let isPlanted = false;

  const here = openWith({
    host: {
      ...changed,
      openCore: async () => {
        const core = await newCore();

        return {
          ...core,
          step: (bytes) => {
            const input = decodeCoreInput(bytes);

            const isBad =
              isPlanted &&
              input.ok &&
              input.value.kind.case === "load" &&
              input.value.kind.value.entries.some((entry) => {
                if (bad === "once") {
                  return true;
                }

                const saved = settledIn(entry);

                return saved?.clientId === "A" && saved.number === (bad === "once at A4" ? 4 : bad);
              });

            if (isBad) {
              isPlanted = bad !== "once" && bad !== "once at A4";

              throw new CoreTrapped("planted");
            }

            return core.step(bytes);
          },
        };
      },
    },
  });

  const ann = await joined(here, "A");

  ann.edit(edit("A1/x", "ann", [create("card", { x: 0 })]));
  await hears(ann, "A1 saved");

  if (hasSnapshot) {
    await fills(here, [1, 2]);
    await eventually("a checked snapshot", () => isChecked(here));
    await settle();
  }

  await fills(here, more);

  for (const number of [2, 3, 4, 5]) {
    ann.edit(move(number));
    await hears(ann, `A${number} saved`);
  }

  await here.another();
  ann.edit(move(99));
  await eventually("the end of the first room", () => ann.connection() === "closed");
  isPlanted = true;

  return {
    ...here,
    repair: () => {
      isPlanted = false;
    },
  };
}

async function comesBack(here: World, position: number): Promise<Tab> {
  let isOver = false;

  const coming = joined(here, "A", { position }).finally(() => {
    isOver = true;
  });

  while (!isOver) {
    await settle();
    here.clock.pass(0);
  }

  return coming;
}

test.each([
  ["from entry 1", false, [], 3, {}],
  ["from a snapshot", true, [], 5, {}],
  ["after more than one page of the log", true, [3, 4], 7, {}],
  [
    "in a room that keeps only its newest entries",
    true,
    [3, 4],
    7,
    { memory: { keptLogBytes: 0 } },
  ],
] as const)(
  "a stored entry that stops the core leaves the canvas readable up to the entry before it, %s (R4)",
  async (_, hasSnapshot, more, head, changed) => {
    const here = await broken(4, hasSnapshot, more, changed);
    const ann = await comesBack(here, 0);

    await hears(ann, `entry ${head} is A3`);
    expect(ann.heard[0]).toBe(`welcome ann as A at ${head}`);
    await settle();
    expect(ann.heard.filter((line) => line.includes("is A4"))).toEqual([]);
    expect(messagesIn(here)).toEqual([
      expect.stringContaining(`entry ${head + 1} of "canvas" stops the core`),
    ]);
  },
);

test("on a canvas that can only be read, an edit is neither stored nor refused, and the page hears why again and again", async () => {
  const here = await broken(4);
  const ann = await comesBack(here, 0);
  const batches = here.batches.length;

  ann.edit(move(6));
  ann.edit(move(7));
  await hears(ann, "later 6");
  here.clock.pass(5000);
  await hears(ann, "later 7");
  here.clock.pass(5000);
  await settle();
  expect(ann.heard.filter((line) => line.startsWith("later"))).toEqual([
    "later 6",
    "later 7",
    "later 7",
  ]);
  expect(new Set(ann.whyLater())).toEqual(new Set([LaterReason.readOnly]));
  expect(ann.heard.filter((line) => /saved|refused/u.test(line))).toEqual([]);
  expect(here.batches).toHaveLength(batches);
  ann.edit(move(8));
  ann.leaves();
  await settle();
  expect(here.clock.sleeping()).not.toContain(5000);
});

test("on a canvas that can only be read, every edit that the log has is still saved, also the one that stops the core", async () => {
  const here = await broken(4);
  const ann = await comesBack(here, 0);

  ann.edit(move(3));
  ann.edit(move(4));
  await hears(ann, "A3 saved");
  await hears(ann, "A4 saved");
  expect(ann.savedAt).toEqual(["A3 at 3", "A4 at 4"]);
});

test("a page that has more than the server can read stays, and nobody comes in from beyond the log", async () => {
  const here = await broken(4);
  const ann = await comesBack(here, 5);

  expect(ann.heard).toEqual(["welcome ann as A at 5"]);
  ann.say({ case: "edit", value: named(move(6).edit, 5) }, 1);
  await hears(ann, "later 6");
  expect(ann.heard.filter((line) => line.includes("refused"))).toEqual([]);

  const other = newTab(here);

  other.say({
    case: "hello",
    value: {
      protocol: 6,
      clientId: "A",
      historyId: "history",
      position: 6,
      page: new Uint8Array(16),
      pass: "",
    },
  });
  await eventually("a closed connection", () => other.connection() === "closed");
});

test("a page whose connection breaks while it hears that its edit waits leaves no timer behind", async () => {
  const here = await broken(4);
  const ann = await comesBack(here, 0);

  ann.breaks();
  ann.edit(move(6));
  await eventually("a closed connection", () => ann.connection() === "closed");
  here.clock.pass(5000);
  await settle();
  expect(here.clock.sleeping()).not.toContain(5000);
});

test("a canvas that can only be read takes no save of an artifact", async () => {
  const here = await broken(4);

  await comesBack(here, 0);
  await expect(here.rooms.door("canvas")).rejects.toThrow("can only be read (R4)");
});

test("when a core stops while it loads and the next one does not, the canvas has its whole log and takes edits", async () => {
  const here = await broken("once");
  const ann = await comesBack(here, 0);

  expect(ann.heard[0]).toBe("welcome ann as A at 5");
  ann.edit(move(6));
  await hears(ann, "A6 saved");
  expect(ann.savedAt).toEqual(["A6 at 6"]);

  const batch = here.batches.at(-1);

  expect(batch?.expectedHead, "the head of the core").toBe(5);
  expect(
    readEdits(batch?.entries ?? [])[0]?.changes,
    "what the entry before it left",
  ).toMatchObject([{ kind: { value: { replaced: { kind: { value: 5 } } } } }]);
  expect(messagesIn(here)).toEqual([
    'a core stopped while it loaded "canvas", and another one did not',
  ]);
});

test("the welcome of a canvas that can only be read names the newest saved entry, and 0 otherwise", async () => {
  const here = await broken(4);
  const ann = await comesBack(here, 0);

  expect(ann.unreadUpTo).toEqual([5]);
  expect((await comesBack(await broken("once"), 0)).unreadUpTo).toEqual([0]);
});

test("after a repair, reopen lets everybody edit again, and an edit that waited is saved once", async () => {
  const here = await broken(4);
  const ann = await comesBack(here, 0);

  ann.edit(move(6));
  await hears(ann, "later 6");
  here.repair();
  await here.rooms.reopen("canvas");
  expect(ann.connection()).toBe("closed");
  expect(ann.reason()).toBe(ReconnectReason.steppedDown);

  const again = await comesBack(here, 3);

  expect(again.unreadUpTo).toEqual([0]);
  await hears(again, "entry 5 is A5");
  again.edit(move(6));
  await hears(again, "A6 saved");
  again.edit(move(6));
  await eventually("a second answer", () => again.savedAt.length === 2);
  expect(again.savedAt).toEqual(["A6 at 6", "A6 at 6"]);
  expect(messagesIn(here)).toHaveLength(1);
});

test("reopen without a repair gives the same state and the same alert again", async () => {
  const here = await broken(4);

  await comesBack(here, 0);
  await here.rooms.reopen("canvas");

  const again = await comesBack(here, 0);

  expect(again.heard[0]).toBe("welcome ann as A at 3");
  expect(again.unreadUpTo).toEqual([5]);

  const alert = 'open it again with rooms.reopen("canvas")';

  expect(messagesIn(here)).toEqual([
    expect.stringContaining(alert),
    expect.stringContaining(alert),
  ]);
});

test("reopen of a canvas that nobody has open does nothing", async () => {
  const here = await broken(4);

  await here.rooms.reopen("another");
  expect(here.rooms.state("another")).toBe("closed");
  expect(messagesIn(here)).toEqual([]);
});

async function comes(here: World, position: number, sub = "bo"): Promise<Tab> {
  const tab = newTab(here, null);
  const iat = Math.floor(here.clock.now() / 1000);

  const pass = signByHand({
    ...{ sub, name: "Bo", canvas: "canvas", history: "history", position },
    ...{ scope: "view", iat, exp: iat + 600 },
  });

  tab.say({
    case: "hello",
    value: {
      ...{ protocol: 6, clientId: "", historyId: "", position: 0, pass },
      page: new Uint8Array(16),
    },
  });
  await eventually("an answer to the hello", () => {
    here.clock.pass(0);

    return tab.heard.length > 0;
  });

  return tab;
}

const withPasses: Partial<Host> = {
  passes: { secrets: [secret], watches: true, reach: "this_computer" },
};

test("whoever is new comes in to read, with a pass for the newest stored entry", async () => {
  const here = await broken(4, false, [], withPasses);

  const at = await here.rooms.reached("canvas");

  expect(at).toEqual({ history: "history", position: 5 });

  const bo = await comes(here, at.position);

  await hears(bo, "entry 3 is A3");
  expect(bo.heard).toContain("rights canView");
  expect(bo.connection()).toBe("open");

  const ahead = await comes(here, at.position + 1);

  expect([ahead.reason(), ahead.connection()]).toEqual([ReconnectReason.passNeeded, "closed"]);
  await expect(here.rooms.door("canvas")).rejects.toThrow("can only be read");
});

test("on a canvas that can only be read, a removal shuts out here and does not say that it is stored", async () => {
  const here = await broken(4, false, [], withPasses);
  const { position } = await here.rooms.reached("canvas");
  const ann = await comes(here, position, "ann");
  const ben = await comes(here, position, "ben");
  const batches = here.batches.length;

  await hears(ben, "entry 3 is A3");
  expect(await endAccess(here.rooms, here.out, "canvas", "ben")).toBe("out_here_only");
  expect([ann.connection(), ben.connection()]).toEqual(["open", "closed"]);

  const again = await comes(here, position, "ben");

  expect([again.reason(), again.connection()]).toEqual([ReconnectReason.passNeeded, "closed"]);
  await hears(await comes(here, position, "bo"), "entry 3 is A3");
  expect(here.batches).toHaveLength(batches);
});

test("a core that is loaded again from the journal has every entry, also in a room that forgets them", async () => {
  const here = await broken("once at A4", true, [3, 4, 5], { memory: { keptLogBytes: 0 } });
  const ann = await comesBack(here, 0);

  expect(ann.unreadUpTo).toEqual([0]);
  ann.edit(edit("A6/x", "ann", [set("3-0", "x", 1), set("4-14", "x", 1), set("card", "x", 6)]));
  await hears(ann, "A6 saved");
  expect(messagesIn(here)).toEqual([
    'a core stopped while it loaded "canvas", and another one did not',
  ]);
});
