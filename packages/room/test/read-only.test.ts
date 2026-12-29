import { CoreTrapped } from "@sanguine.build/core";
import { decodeEntry, LaterReason, ReconnectReason } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { secret, signByHand } from "../../access/test/by-hand.ts";
import { decodeCoreInput } from "../../core/gen/core.ts";
import {
  bytesOf,
  create,
  created,
  edit,
  entry,
  newCore,
  readEdits,
  set,
} from "../../core/test/words.ts";
import { settledIn } from "@sanguine.build/core";
import { patience, unusedMs } from "../src/budget.ts";
import { format } from "../src/format.ts";
import type { Host } from "../src/rooms.ts";
import {
  eventually,
  hears,
  joined,
  named,
  newTab,
  passesMs,
  passesUntil,
  settle,
  type Tab,
  type World,
} from "./harness.ts";
import { fills, isChecked, messagesIn, openWith } from "./with-snapshots.ts";

const move = (number: number) => edit(`A${number}/x`, "ann", [set("card", "x", number)]);

const stores = (here: World, entries: ReadonlyArray<Uint8Array>): Promise<void> =>
  here.another(async (owner) => {
    for (const each of entries) {
      const expectedHead = Number(
        here.database.prepare("SELECT max(position) AS head FROM entry").get()?.["head"],
      );

      const batch = { ...owner, log: "", batchId: `entry ${expectedHead + 1}`, expectedHead };

      expect(await here.journal.commit({ ...batch, entries: [each] })).toEqual({
        tag: "stored",
        head: expectedHead + 1,
      });
    }
  });

const removeBen = async (here: World) =>
  (
    await here.rooms.endAccess("canvas", {
      personId: "ben",
      endsRuns: true,
      by: "owner",
      requestId: new Uint8Array(16).fill(7),
    })
  ).tag;

const removal = (personId: string, id = 0): Uint8Array =>
  bytesOf({
    ...{ format, writers: [], savedAt: 1 },
    kind: {
      case: "accessEnded",
      value: { personId, endsRuns: true, requestId: new Uint8Array(16).fill(id), by: "owner" },
    },
  });

const another = (name: string, text = "") => bytesOf(entry(name, "ann", [created(name, { text })]));

async function broken(
  bad: number | "once" | "once at A4" | "a removal",
  hasSnapshot = false,
  more: ReadonlyArray<number> = [],
  changed: Partial<Host> = {},
  rest: ReadonlyArray<Uint8Array> = [],
  beforeSnapshot?: (world: World) => Promise<void>,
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

                if (bad === "a removal") {
                  const read = decodeEntry(entry);

                  return read.ok && read.value.kind.case === "accessEnded";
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
    await beforeSnapshot?.(here);
    await fills(here, [1, 2]);
    await eventually("a checked snapshot", () => isChecked(here));
    await settle();
  }

  await fills(here, more);

  for (const number of [2, 3, 4, 5]) {
    ann.edit(move(number));
    await hears(ann, `A${number} saved`);
  }

  await stores(here, rest);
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

  const alert = 'After the repair, open it again with reopen("canvas")';

  expect(messagesIn(here)).toEqual([
    expect.stringContaining(alert),
    expect.stringContaining(alert),
  ]);
});

test("a canvas that can only be read also ends when nobody uses it, and after a repair the next one can edit", async () => {
  const here = await broken(4);
  const ann = await comesBack(here, 0);

  ann.edit(move(6));
  await hears(ann, "later 6");
  ann.leaves();
  here.repair();
  await passesMs(here, unusedMs);
  await eventually("the end of the room", () => here.rooms.state("canvas") === "closed");

  const again = await comesBack(here, 3);

  expect(again.unreadUpTo).toEqual([0]);
  again.edit(move(6));
  await hears(again, "A6 saved");
  expect(messagesIn(here)).toHaveLength(1);
});

test("reopen of a canvas that nobody has open does nothing", async () => {
  const here = await broken(4);

  await here.rooms.reopen("another");
  expect(here.rooms.state("another")).toBe("closed");
  expect(messagesIn(here)).toEqual([]);
});

async function comes(here: World, position: number, sub = "bo", agent?: string): Promise<Tab> {
  const tab = newTab(here, null);
  const iat = Math.floor(here.clock.now() / 1000);

  const pass = signByHand({
    ...{ sub, name: "Bo", canvas: "canvas", history: "history", position },
    ...{ scope: "view", iat, exp: iat + 600 },
    ...(agent !== undefined && { act: { sub: agent, name: "Bot" } }),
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

    return tab.heard.length > 0 || tab.connection() === "closed";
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
  expect(await removeBen(here)).toBe("out_here_only");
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

const isOut = (tab: Tab) => {
  expect(tab.heard).toEqual(["reconnect"]);
  expect([tab.reason(), tab.connection()]).toEqual([ReconnectReason.passNeeded, "closed"]);
};

const large = "t".repeat(60_000);

test.each([
  ["behind the entry that stops the core", 4, [removal("ben"), another("Z1/x")], 3, 6],
  ["in the entry that stops the core", "a removal", [removal("ben"), another("Z1/x")], 5, 6],
  [
    "many pages behind it",
    4,
    [...Array.from({ length: 80 }, (_, at) => another(`Z${at + 1}/x`, large)), removal("ben")],
    3,
    86,
  ],
  ["twice", 4, [removal("ben"), another("Z1/x"), removal("ben")], 3, 8],
  [
    "twice, many pages apart, in a room that forgets its older entries,",
    4,
    [
      removal("ben"),
      ...Array.from({ length: 80 }, (_, at) => another(`Z${at + 1}/x`, large)),
      removal("ben"),
    ],
    3,
    87,
    { memory: { keptLogBytes: 0 } },
  ],
] as const)(
  "whoever was removed %s does not get in to read, and the others do",
  async (_, bad, rest, last, removedAt, changed: Partial<Host> = {}) => {
    const here = await broken(bad, false, [], { ...withPasses, ...changed }, rest);
    const read = `entry ${last} is A${last}`;

    await hears(await comes(here, 0, "ann"), read);
    isOut(await comes(here, removedAt - 1, "ben"));
    isOut(await comes(here, removedAt - 1, "ben", "planner"));
    await hears(await comes(here, removedAt - 1, "ann", "ben"), read);
    await hears(await comes(here, removedAt, "ben"), read);
  },
);

test.each([
  ["nobody can decode", Uint8Array.of(8, format, 255), 'read entry 7 of "canvas"'],
  [
    "has no kind",
    bytesOf({ format, writers: [], savedAt: 1, kind: { case: "unknown" } }),
    'read entry 7 of "canvas"',
  ],
  ["has another format", Uint8Array.of(8, format + 1), "This version needs format"],
])(
  "nobody gets in when an entry behind the one that stops the core %s",
  async (_, unreadable, why) => {
    const here = await broken(4, false, [], withPasses, [another("Z1/x"), unreadable]);

    for (const sub of ["ann", "ben"]) {
      const tab = await comes(here, 7, sub);

      expect([tab.heard, tab.connection()]).toEqual([[], "closed"]);
    }

    expect(here.problems.map(({ error }) => String(error.cause)).join()).toContain(why);
    await expect(here.rooms.reached("canvas")).rejects.toThrow();
  },
);

async function ends(here: World): Promise<void> {
  await eventually("the end of the room", () => {
    here.clock.pass(1000);

    return here.rooms.state("canvas") === "closed";
  });
}

test("a removal that another server stored after the call lets the person in with a new pass", async () => {
  const here = await broken(4, false, [], withPasses);

  expect(await removeBen(here)).toBe("out_here_only");
  isOut(await comes(here, 5, "ben"));
  await stores(here, [removal("ben", 7)]);
  await ends(here);
  await hears(await comes(here, 5, "ann"), "entry 3 is A3");
  isOut(await comes(here, 5, "ben"));
  await hears(await comes(here, 6, "ben"), "entry 3 is A3");
});

test("a removal that another server stored before the call does not end the call", async () => {
  const here = await broken(4, false, [], withPasses);

  await hears(await comes(here, 5, "ann"), "entry 3 is A3");
  await stores(here, [removal("ben")]);
  expect(await removeBen(here)).toBe("not_yet");
  await ends(here);
  await hears(await comes(here, 6, "ann"), "entry 3 is A3");
  isOut(await comes(here, 6, "ben"));
  expect(await removeBen(here)).toBe("out_here_only");
  isOut(await comes(here, 6, "ben"));
});

test("an older removal does not end a newer call", async () => {
  const here = await broken(4, false, [], withPasses, [removal("ben")]);

  expect(await removeBen(here)).toBe("out_here_only");
  await stores(here, [another("Z1/x")]);
  await ends(here);
  await hears(await comes(here, 5, "ann"), "entry 3 is A3");
  isOut(await comes(here, 7, "ben"));
});

test("reopen lets nobody in who was shut out, neither before the repair nor after it", async () => {
  const here = await broken(4, false, [], withPasses);

  expect(await removeBen(here)).toBe("out_here_only");
  await here.rooms.reopen("canvas");
  await hears(await comes(here, 5, "ann"), "entry 3 is A3");
  isOut(await comes(here, 5, "ben"));
  here.repair();
  await here.rooms.reopen("canvas");
  await hears(await comes(here, 5, "ann"), "entry 5 is A5");
  isOut(await comes(here, 5, "ben"));
  isOut(await comes(here, 5, "ben", "planner"));
});

test("reopen without a repair finds again who was removed", async () => {
  const here = await broken(4, false, [], withPasses, [removal("ben")]);

  await hears(await comes(here, 5, "ann"), "entry 3 is A3");
  await here.rooms.reopen("canvas");
  isOut(await comes(here, 5, "ben"));
  await hears(await comes(here, 6, "ben"), "entry 3 is A3");
});

test("S17: fewer permissions leave read-only connections alone", async () => {
  const here = await broken(4, false, [], withPasses);
  const ben = await comes(here, 5, "ben");
  await hears(ben, "entry 3 is A3");

  const result = await here.rooms.endAccess("canvas", {
    personId: "ben",
    endsRuns: false,
    by: "owner",
    requestId: new Uint8Array(16).fill(8),
  });

  expect(result).toEqual({ tag: "not_yet" });
  expect(ben.connection()).toBe("open");
  expect(here.out.has("canvas", "ben")).toBe(false);
});

test("S17: an interrupted call is cleared by its exact removal after repair", async () => {
  const here = await broken(4, false, [], withPasses);
  const ben = await comes(here, 5, "ben");
  await hears(ben, "entry 3 is A3");
  const lost = Promise.withResolvers<never>();
  here.confirm(() => lost.promise);
  const interrupted = removeBen(here);
  expect(ben.connection()).toBe("closed");
  await passesMs(here, patience.answerMs);
  expect(await interrupted).toBe("not_yet");
  expect(here.out.has("canvas", "ben")).toBe(true);
  here.confirm((really) => really());
  here.repair();
  await here.rooms.reopen("canvas");
  await hears(await comes(here, 5, "ann"), "entry 5 is A5");
  await expect(
    here.rooms.endAccess("canvas", {
      personId: "ann",
      by: "owner",
      requestId: new Uint8Array(16).fill(7),
      endsRuns: true,
    }),
  ).rejects.toThrow("request id");
  expect(here.out.has("canvas", "ann")).toBe(false);

  const unrelated = await here.rooms.endAccess("canvas", {
    personId: "ben",
    by: "owner",
    requestId: new Uint8Array(16).fill(8),
    endsRuns: true,
  });

  expect(unrelated.tag).toBe("stored");
  isOut(await comes(here, 6, "ben"));
  expect(await removeBen(here)).toBe("stored");
  await hears(await comes(here, 7, "ben"), "entry 5 is A5");
});

test("S17: a failed request index leaves the snapshot readable and the removal retryable", async () => {
  const here = await broken(4, true, [], withPasses, [removal("bo")]);
  here.finds(async () => {
    throw new Error("history unavailable");
  });
  let done = false;

  const opening = here.rooms
    .reached("canvas")
    .catch(String)
    .finally(() => {
      done = true;
    });

  await passesUntil(here, () => done);
  expect(await opening).toEqual({ history: "history", position: 8 });
  const ann = await comes(here, 8, "ann");
  const ben = await comes(here, 8, "ben");
  await hears(ben, "entry 5 is A3");
  const call = removeBen(here);
  expect(ben.connection()).toBe("closed");
  await passesMs(here, 3000);
  expect(await call).toBe("out_here_only");
  expect(ann.connection()).toBe("open");
  isOut(await comes(here, 8, "ben"));
  here.finds((find) => find());
  expect(await removeBen(here)).toBe("out_here_only");
  here.repair();
  await here.rooms.reopen("canvas");
  expect(await removeBen(here)).toBe("stored");
  expect(here.out.has("canvas", "ben")).toBe(false);
});

test("S17: a conflicting id before the snapshot cannot leave a local shut-out", async () => {
  const here = await broken(4, true, [], withPasses, [], async (world) => {
    const stored = await world.rooms.endAccess("canvas", {
      personId: "bo",
      by: "owner",
      endsRuns: true,
      requestId: new Uint8Array(16).fill(7),
    });

    expect(stored.tag).toBe("stored");
  });

  await here.rooms.reached("canvas");
  await expect(removeBen(here)).rejects.toThrow("request id");
  expect(here.out.has("canvas", "ben")).toBe(false);
  await hears(await comes(here, 8, "ben"), "entry 6 is A3");
});
