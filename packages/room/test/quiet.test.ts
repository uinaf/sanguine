import { LaterReason, ReconnectReason } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import type { Kept } from "../../client/src/client.ts";
import { otherSecret, secret, signByHand } from "../../access/test/by-hand.ts";
import { asks, create, edit, endRun, set } from "../../core/test/words.ts";
import { clockMarginMs, dragsMs, holdMs, quiet } from "../src/budget.ts";
import { type Claims, type Host, openRooms } from "../src/rooms.ts";
import {
  becomes,
  hears,
  joined,
  named,
  newTab,
  openWorld,
  passesMs,
  passUntil,
  settle,
  withDigest,
  type World,
} from "./harness.ts";
import { keptEachTime } from "./kept.ts";
import { arrives, passes, type Person } from "./people.ts";

const helloOf = (clientId = "", historyId = "") => ({
  ...{ protocol: 6, clientId, historyId, position: 0 },
  ...{ pass: "", page: new Uint8Array(16) },
});

const toldMs = holdMs - clockMarginMs;
const card = edit("A1/x", "ann", [create("card", { x: 0 })]);
const move = edit("A2/x", "ann", [set("card", "x", 1)]);

type Gate = {
  readonly claims: (real: Claims) => Claims;
  readonly shut: () => void;
  readonly open: (isOwner?: boolean) => void;
  readonly asked: () => number;
};

function newGate(): Gate {
  let answer: PromiseWithResolvers<boolean> | undefined;
  let asked = 0;

  return {
    claims: (real) => ({
      ...real,
      open: async (...given) => {
        const { claim, kept } = await real.open(...given);

        return {
          claim,
          kept: {
            ...kept,
            leftMs: () => (answer === undefined ? kept.leftMs() : 0),
            mayShow: () => {
              asked += 1;

              return answer?.promise ?? true;
            },
          },
        };
      },
    }),
    shut: () => {
      answer = Promise.withResolvers();
    },
    open: (isOwner = true) => {
      answer?.resolve(isOwner);
      answer = undefined;
    },
    asked: () => asked,
  };
}

function openGated(changed: Partial<Host> = {}): { here: World; gate: Gate } {
  const gate = newGate();

  return { here: openWorld(changed, undefined, { claims: gate.claims }), gate };
}

const drag = (x: number) =>
  ({
    case: "drag",
    value: {
      objectId: "card",
      fields: [{ name: "x", value: { kind: { case: "whole", value: x } } }],
      nextEdit: 9,
    },
  }) as const;

test("a quiet room sends nothing about its canvas, and then everything in order", async () => {
  const { here, gate } = openGated();
  const [ann, bo] = [await joined(here, "A"), await joined(here, "B", { author: "bo" })];

  ann.edit(card);
  await hears(bo, "entry 1 is A1");
  await hears(ann, "A1 saved");
  gate.shut();

  const [annHad, boHad] = [ann.heard.length, bo.heard.length];

  ann.edit(move);
  ann.say(drag(7));
  ann.edit(edit("A3/x", "ann", [create("card")]));
  bo.say({ case: "ping", value: {} });
  await becomes(() => here.batches.length, 2);
  await settle();
  expect(ann.heard.slice(annHad), "no entry and no answer").toEqual([]);
  expect(bo.heard.slice(boHad), "an answer to its ping only").toEqual(["pong"]);

  gate.open();
  await hears(ann, "A3 refused objectExists");
  await hears(ann, "A2 saved");
  expect(ann.heard[annHad]).toBe("entry 2 is A2");
  expect(ann.heard.slice(annHad + 1).toSorted()).toEqual(["A2 saved", "A3 refused objectExists"]);
  await hears(bo, "A drags card to 7");
  expect(bo.heard.slice(boHad)).toEqual(["pong", "entry 2 is A2", "A drags card to 7"]);
  expect([ann.connection(), bo.connection()]).toEqual(["open", "open"]);
});

test("a drag that others see goes on after a quiet moment, and does not end in between", async () => {
  const { here, gate } = openGated();
  const [ann, bo] = [await joined(here, "A"), await joined(here, "B", { author: "bo" })];

  ann.edit(card);
  await hears(bo, "entry 1 is A1");
  ann.say(drag(1));
  await hears(bo, "A drags card to 1");
  gate.shut();

  for (const x of [2, 3]) {
    ann.say(drag(x));
    await passesMs(here, dragsMs);
  }

  gate.open();
  await hears(bo, "A drags card to 3");
  expect(bo.heard.slice(2)).toEqual(["A drags card to 1", "A drags card to 3"]);
});

test("a page that comes to a quiet room waits for its welcome", async () => {
  const { here, gate } = openGated();

  await joined(here, "A");
  gate.shut();

  const bo = newTab(here, "bo");

  bo.say({ case: "hello", value: helloOf("", "") });
  await settle();
  expect(bo.heard).toEqual([]);
  gate.open();
  await becomes(() => bo.heard.length, 1);
  expect(bo.heard[0]).toContain("welcome bo");
});

test("a page hears its welcome before what others saved in the meantime", async () => {
  const { here, gate } = openGated();
  const ann = await joined(here, "A");

  gate.shut();

  const bo = newTab(here, "bo");

  bo.say({ case: "hello", value: helloOf() });
  await settle();
  ann.edit(card);
  await becomes(() => here.batches.length, 1);
  await settle();
  expect(bo.heard).toEqual([]);
  gate.open();
  await hears(ann, "A1 saved");
  await hears(bo, "entry 1 is A1");
  expect(bo.heard).toEqual([expect.stringMatching(/^welcome bo as .* at \d$/u), "entry 1 is A1"]);
});

test("a page gets no welcome when the room falls silent while it looks up the page", async () => {
  const { promise: known, resolve: answer } = Promise.withResolvers<boolean>();
  let questions = 0;

  const { here, gate } = openGated({
    clients: {
      knows: () => {
        questions += 1;

        return known;
      },
      remember: async () => {},
    },
  });

  const ann = newTab(here);

  ann.say({ case: "hello", value: helloOf("A", "") });
  await becomes(() => questions, 1);
  gate.shut();
  answer(true);
  await settle();
  expect(ann.heard).toEqual([]);
  gate.open();
  await hears(ann, "welcome ann as A at 0");
});

test("a welcome that waits for the claim names what was saved in the meantime", async () => {
  const known = Promise.withResolvers<boolean>();
  let questions = 0;

  const { here, gate } = openGated({
    clients: {
      knows: async (_, client) => {
        questions += 1;

        return client === "B" ? known.promise : true;
      },
      remember: async () => {},
    },
  });

  const ann = await joined(here, "A");
  const bo = newTab(here, "bo");

  bo.say({ case: "hello", value: helloOf("B", "") });
  await becomes(() => questions, 2);
  gate.shut();
  known.resolve(true);
  await settle();
  ann.edit(card);
  await becomes(() => here.batches.length, 1);
  await settle();
  expect(bo.heard).toEqual([]);
  gate.open();
  await hears(bo, "entry 1 is A1");
  expect(bo.heard).toEqual(["welcome bo as B at 1", "entry 1 is A1"]);
});

test("a quiet room grants no hold, and does it when it speaks again", async () => {
  const { here, gate } = openGated();
  const ann = await joined(here, "A");

  gate.shut();
  ann.say({ case: "hold", value: { grab: 1, objectIds: ["card"], over: false } });
  await settle();
  expect(ann.heard).toEqual(["welcome ann as A at 0"]);
  gate.open();
  await becomes(() => ann.heard.slice(1), [`hold 1 for ${toldMs}`]);
});

test("a question about an edit is answered when the room speaks again", async () => {
  const { here, gate } = openGated();
  const ann = await joined(here, "A");

  gate.shut();

  const value = {
    ...{ editNumber: 1, digest: new Uint8Array(32), madeIn: "history", madeAt: 0 },
    random: new Uint8Array(16),
  };

  ann.say({ case: "question", value });
  await settle();
  expect(ann.heard).toEqual(["welcome ann as A at 0"]);
  gate.open();
  await becomes(() => ann.heard.slice(1), ["found 1 not up to 0"]);
});

test("a stop waits with a word of the room, also behind more edits than the room keeps", async () => {
  const { here, gate } = openGated();
  const ann = await joined(here, "A");
  const text = "x".repeat(50_000);

  gate.shut();

  for (let number = 1; number <= 16; number += 1) {
    const fields = { a: text, b: text, c: text, d: text };

    ann.edit(edit(`A${number}/x`, "ann", [create(`large ${number}`, fields)]));
  }

  ann.edit(asks("A17/x", "ann", endRun(1, "stopped")));
  await settle();
  await passesMs(here, quiet.tellAfterMs);
  expect(ann.heard.filter((line) => line.startsWith("later")).at(-1)).toBe("later 17");
});

test("a page that comes to a quiet room and leaves again stays in no memory", async () => {
  const { here, gate } = openGated();

  await joined(here, "A");
  gate.shut();

  const hello = helloOf("", "");

  const kept = await keptEachTime(async () => {
    const bo = newTab(here, "bo");

    bo.say({ case: "hello", value: hello });
    await settle();
    bo.leaves();
    await settle();
  });

  expect(kept).toBeLessThan(5);
});

test("a room that is quiet for a moment says nothing about it", async () => {
  const { here, gate } = openGated();
  const ann = await joined(here, "A");

  gate.shut();
  ann.edit(card);
  await becomes(() => here.batches.length, 1);
  await passesMs(here, quiet.tellAfterMs - 1);
  gate.open();
  await hears(ann, "A1 saved");
  await passesMs(here, 60_000);
  expect(ann.heard).toEqual(["welcome ann as A at 0", "entry 1 is A1", "A1 saved"]);
});

test("a quiet room says why an edit waits, only to its page, and sends all away after 30 seconds", async () => {
  const { here, gate } = openGated();
  const [ann, bo] = [await joined(here, "A"), await joined(here, "B", { author: "bo" })];

  gate.shut();
  ann.edit(card);
  await becomes(() => here.batches.length, 1);
  await settle();
  await passesMs(here, quiet.tellAfterMs);
  expect(ann.heard.slice(1)).toEqual(["later 1"]);
  expect(ann.whyLater()).toEqual([LaterReason.quiet]);
  await passesMs(here, quiet.leaveMs - quiet.tellAfterMs - 1);
  expect(ann.heard.slice(1)).toEqual(Array.from({ length: 6 }, () => "later 1"));
  expect(bo.heard.slice(1)).toEqual([]);
  await passesMs(here, 1);
  expect([ann.heard.at(-1), bo.heard.at(-1)]).toEqual(["reconnect", "reconnect"]);
  expect(ann.reason()).toBe(ReconnectReason.steppedDown);

  const again = newTab(here);

  again.say({
    case: "hello",
    value: helloOf("A", "history"),
  });
  await passesMs(here, 60_000);
  expect([again.connection(), again.heard.length], "no welcome, and no answer").toEqual([
    "open",
    0,
  ]);
  gate.open();
  await hears(again, "entry 1 is A1");
});

test("a quiet room whose canvas somebody else has steps down", async () => {
  const { here, gate } = openGated();
  const ann = await joined(here, "A");

  gate.shut();
  ann.edit(card);
  await becomes(() => here.batches.length, 1);
  gate.open(false);
  await hears(ann, "reconnect");
  expect(ann.heard).toEqual(["welcome ann as A at 0", "reconnect"]);
});

test("a room at rest asks nothing and has no timer, also after it was quiet", async () => {
  const { here, gate } = openGated();
  const ann = await joined(here, "A");

  gate.shut();
  ann.edit(card);
  await becomes(() => here.batches.length, 1);
  await passesMs(here, quiet.tellAfterMs);
  gate.open();
  await hears(ann, "A1 saved");
  await settle();

  const asked = gate.asked();

  expect(here.clock.sleeping()).toEqual([]);
  await passesMs(here, 3_600_000);
  expect(gate.asked()).toBe(asked);
  expect(here.clock.sleeping()).toEqual([]);
});

test("a page hears of an outage before it gives up, however the journal fails", async () => {
  for (const how of ["no answer", "an error"]) {
    const { promise: over, resolve: end } = Promise.withResolvers<undefined>();
    let isOut = false;

    const here = openWorld({}, undefined, {
      extend: (really) => async (owners) => {
        if (isOut) {
          await over;
        }

        return really(owners);
      },
    });

    const ann = await joined(here, "A");

    isOut = true;
    here.answer(async () => {
      if (how === "no answer") {
        await over;
      }

      throw new Error("the database is away");
    });
    ann.edit(card);
    await becomes(() => here.batches.length, 1);

    for (let waited = 0; waited < 9500 && ann.heard.length === 1; waited += 100) {
      here.clock.pass(100);
      await settle();
    }

    expect(ann.heard.slice(1), how).toEqual(["later 1"]);
    end(undefined);
  }
});

test("two servers: the one that stood still says nothing of a canvas that the other one took", async () => {
  const here = openWorld();
  const [ann, bo] = [await joined(here, "A"), await joined(here, "B", { author: "bo" })];

  ann.edit(card);
  await hears(bo, "entry 1 is A1");
  await hears(ann, "A1 saved");

  const [annHad, boHad] = [ann.heard.length, bo.heard.length];

  here.clock.jump(here.clock.now() + 10_000);

  const other = openRooms(here.host("the other server"), here.out);
  const cem = newTab({ ...here, rooms: other }, "cem");

  cem.say({ case: "hello", value: helloOf("", "") });
  await hears(cem, "entry 1 is A1");
  bo.say(drag(3));
  ann.edit(move);
  await passesMs(here, 1000);
  await hears(ann, "reconnect");
  expect(ann.heard.slice(annHad)).toEqual(["reconnect"]);
  expect(bo.heard.slice(boHad)).toEqual(["reconnect"]);

  const stopped = other.stop();

  await passesMs(here, 1000);
  await stopped;
});

async function openSigned(changed: Partial<Host> = {}) {
  const { here, gate } = openGated({
    ...changed,
    passes: { secrets: [secret], watches: true, reach: "this_computer" },
  });

  const signs = (lasts: number, scope = "view edit", key = secret): string => {
    const iat = Math.floor(here.clock.now() / 1000);

    return signByHand(
      {
        ...{ sub: "ann", name: "Ann", canvas: "canvas", history: "history", position: 0 },
        ...{ iat, exp: iat + lasts, scope },
      },
      undefined,
      key,
    );
  };

  const comes = (pass: string) => {
    const tab = newTab(here, null);

    tab.say({ case: "hello", value: { ...helloOf(), pass } });

    return tab;
  };

  const bo = await joined(here, "B", { author: "bo" });

  const changes = async (name: string) => {
    const before = here.batches.length;

    bo.edit(edit(`${name}/x`, "bo", [create(name)]));
    await becomes(() => here.batches.length, before + 1);
    await settle();
  };

  return { here, gate, signs, comes, changes };
}

test.each([
  ["ends", (_: string) => undefined],
  ["is followed by a wrong one", (wrong: string) => wrong],
])("a page whose pass %s while the room is quiet goes, and hears nothing else", async (_, next) => {
  const { here, gate, signs, comes, changes } = await openSigned();
  const ann = comes(signs(4));

  await hears(ann, "rights canView canEdit");
  gate.shut();

  const had = ann.heard.length;
  const wrong = next(signs(600, "view edit", otherSecret));

  await changes("B1");
  expect(ann.heard.slice(had)).toEqual([]);

  if (wrong === undefined) {
    here.clock.pass(4000);
  } else {
    ann.say({ case: "newPass", value: { pass: wrong } });
  }

  await becomes(ann.connection, "closed");
  expect(ann.reason()).toBe(ReconnectReason.passNeeded);
  gate.open();
  await settle();
  expect(ann.heard.slice(had)).toEqual(["reconnect"]);
});

test.each([
  ["with a wrong pass", 600, otherSecret],
  ["whose pass ends before its welcome", 4, secret],
])(
  "a page %s that comes to a quiet room hears only that it needs a pass",
  async (_, lasts, key) => {
    const { here, gate, signs, comes, changes } = await openSigned();

    gate.shut();
    await changes("B1");

    const ann = comes(signs(lasts, "view edit", key));

    await settle();
    here.clock.pass(4000);
    await becomes(ann.connection, "closed");
    gate.open();
    await settle();
    expect([ann.reason(), ...ann.heard]).toEqual([ReconnectReason.passNeeded, "reconnect"]);
  },
);

test("a quiet room takes a new pass and says what it allows, and nothing about the canvas", async () => {
  const { here, gate, signs, comes, changes } = await openSigned();
  const ann = comes(signs(8));

  await hears(ann, "rights canView canEdit");
  gate.shut();

  const had = ann.heard.length;

  await changes("B1");
  here.clock.pass(4000);
  await hears(ann, "passWanted");
  ann.say({ case: "newPass", value: { pass: signs(600, "view") } });
  await hears(ann, "rights canView");
  here.clock.pass(4000);
  await settle();
  expect(ann.heard.slice(had)).toEqual(["passWanted", "rights canView"]);
  expect(ann.connection()).toBe("open");
  gate.open();
  await hears(ann, "entry 1 is B1");
  expect(ann.heard.slice(had)).toEqual(["passWanted", "rights canView", "entry 1 is B1"]);
});

test.each(["before the page comes", "while the room looks up the page"])(
  "a room that falls silent %s says the rights after the welcome, and not before",
  async (when) => {
    const lookup = Promise.withResolvers<undefined>();
    let lookups = 0;

    const { gate, signs, comes } = await openSigned({
      clients: {
        knows: async () => true,
        remember: async (_, _client, { id }) => {
          if (id === "ann") {
            lookups += 1;
            await lookup.promise;
          }
        },
      },
    });

    if (when === "before the page comes") {
      gate.shut();
    }

    const ann = comes(signs(600));

    if (when !== "before the page comes") {
      await becomes(() => lookups, 1);
      gate.shut();
    }

    lookup.resolve(undefined);
    await settle();
    expect(ann.heard).toEqual([]);
    gate.open();
    await hears(ann, "rights canView canEdit");
    expect(ann.heard).toHaveLength(2);
    expect(ann.heard[0]).toContain("welcome ann");
  },
);

type Left = Pick<Kept, "edits" | "unseen">;

async function comesBackInAnOutage(left: Left): Promise<{ here: World; gate: Gate; ann: Person }> {
  const { here, gate } = openGated();
  const before = await joined(here, "A");

  before.say({ case: "edit", value: named(card.edit) });
  await hears(before, "A1 saved");
  await here.another();
  before.say({ case: "edit", value: named(edit("A9/x", "ann", [create("late")]).edit) });
  await hears(before, "reconnect");
  here.finds(async () => {
    throw new Error("the journal is away");
  });

  const kept = { person: "ann", clientId: "A", historyId: "history", nextNumber: 3, ...left };
  const ann = await arrives(here, "ann", kept);

  gate.shut();
  await passes(here, 25_000);
  expect(ann.dials(), "connections in 25 seconds").toBe(1);
  expect(ann.client.picture()).toMatchObject({
    whyLate: "server_quiet",
    list: [{ state: "waiting" }],
  });
  here.finds((really) => really());
  gate.open();
  await passes(here, 6000);
  expect(ann.dials(), "connections").toBe(1);

  return { here, gate, ann };
}

test("a page that only asks for an edit hears that the room is quiet, and gets one true answer", async () => {
  const { here, ann } = await comesBackInAnOutage({
    edits: [],
    unseen: [{ edit: named(move.edit), how: { state: "asked" }, historyId: "history" }],
  });

  expect(ann.client.picture().list).toMatchObject([{ state: "refused", reason: "not saved" }]);
  expect(here.batches, "the card, and what the old server could not store").toHaveLength(2);
});

test("a page whose edit waits for the look hears that the room is quiet, and does not hang up", async () => {
  const { ann } = await comesBackInAnOutage({
    edits: [{ edit: withDigest({ ...named(move.edit), madeAt: 0 }), state: "sent" }],
    unseen: [],
  });

  expect(ann.client.picture().list).toMatchObject([{ state: "saved", position: 2 }]);
});

test("a room without space says so at once and every 5 seconds, only to who waits, and saves once there is space", async () => {
  const { here } = openGated();
  const [ann, bo] = [await joined(here, "A"), await joined(here, "B", { author: "bo" })];

  here.answer(async () => ({ tag: "failed", reason: "full" }));
  ann.edit(card);
  await becomes(() => here.batches.length, 1);
  await settle();
  expect(ann.heard.slice(1)).toEqual(["later 1"]);

  for (let minutes = 1; minutes <= 10; minutes += 1) {
    await passesMs(here, 60_000);
    expect(ann.heard.slice(1)).toEqual(Array.from({ length: 1 + minutes * 12 }, () => "later 1"));
  }

  expect(new Set(ann.whyLater())).toEqual(new Set([LaterReason.storageFull]));
  expect(bo.heard.slice(1)).toEqual([]);
  expect([ann.connection(), bo.connection()]).toEqual(["open", "open"]);

  here.answer(async (batch, really) => really(batch));
  await passUntil(here, ann, "A1 saved");
  await settle();
  expect(here.clock.sleeping()).toEqual([]);

  const heard = ann.heard.length;

  await passesMs(here, 60_000);
  expect(ann.heard).toHaveLength(heard);
});

test("an edit and a stop that come while there is no space hear of it, too", async () => {
  const { here } = openGated();
  const [ann, bo] = [await joined(here, "A"), await joined(here, "B", { author: "bo" })];

  here.answer(async () => ({ tag: "failed", reason: "full" }));
  ann.edit(card);
  await becomes(() => here.batches.length, 1);
  await settle();
  bo.edit(edit("B1/x", "bo", [create("other")]));
  ann.edit(asks("A2/x", "ann", endRun(1, "stopped")));
  await passesMs(here, 5000);
  expect([ann.heard.at(-1), bo.heard.at(-1)]).toEqual(["later 2", "later 1"]);
});

test("a batch that finds no space and then no journal does not say full any more", async () => {
  const { here } = openGated();
  const ann = await joined(here, "A");

  here.answer(async () => ({ tag: "unknown", reason: "full" }));
  ann.edit(card);
  await becomes(() => here.batches.length, 1);
  await settle();
  expect(ann.whyLater()).toEqual([LaterReason.storageFull]);
  here.answer(async () => ({ tag: "failed", reason: "unavailable" }));
  await passesMs(here, 60_000);
  expect(ann.whyLater()).toEqual([LaterReason.storageFull]);
});

test("a room without space that also falls silent goes on to name the space", async () => {
  const { here, gate } = openGated();
  const ann = await joined(here, "A");

  here.answer(async () => ({ tag: "failed", reason: "full" }));
  ann.edit(card);
  await becomes(() => here.batches.length, 1);
  await settle();
  gate.shut();
  await passesMs(here, 25_000);
  expect(ann.whyLater()).toEqual(Array.from({ length: 6 }, () => LaterReason.storageFull));
  expect(ann.connection()).toBe("open");
});
