import { setImmediate } from "node:timers/promises";
import { queryObjects } from "node:v8";

import { permissions, signPass } from "@sanguine.build/access";
import type { Proposal } from "@sanguine.build/core";
import type { Answer } from "@sanguine.build/journal";
import { type ClientMessageKind, encodeClientMessage } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { secret } from "../../access/test/by-hand.ts";
import { create, edit } from "../../core/test/words.ts";
import { dragsMs, patience, silenceMs, unusedMs } from "../src/budget.ts";
import type { Reached } from "../src/rooms.ts";
import {
  named,
  becomes,
  hears,
  joined,
  newTab,
  openWorld,
  passesMs,
  passesUntil,
  reacts,
  settle,
  trappingCore,
  type World,
} from "./harness.ts";
import { keptEachTime } from "./kept.ts";

const card = edit("A1/x", "ann", [create("card", { x: 0 })]);

type Step = (here: World, time: number) => Promise<void>;

const staysEachTime = (here: World, step: Step): Promise<number> =>
  keptEachTime(async (time) => {
    await step(here, time);
    here.batches.length = 0;
    here.problems.length = 0;
  });

test.each<[string, Step]>([
  [
    "was welcomed",
    async (here, time) => {
      const tab = await joined(here, `P${time}`, { position: 1 });

      tab.leaves();
    },
  ],
  [
    "had old entries to catch up",
    async (here, time) => {
      const tab = await joined(here, `P${time}`);

      tab.leaves();
    },
  ],
  [
    "left while its client id was looked up",
    async (here) => {
      const tab = newTab(here);

      await setImmediate();
      tab.say({
        case: "hello",
        value: {
          protocol: 6,
          clientId: "A",
          historyId: "",
          position: 0,
          pass: "",
          page: new Uint8Array(16),
        },
      });
      tab.leaves();
    },
  ],
  [
    "left at once",
    async (here) => {
      newTab(here).leaves();
    },
  ],
  [
    "said nothing",
    async (here) => {
      const tab = newTab(here);

      await setImmediate();
      tab.leaves();
    },
  ],
  [
    "sent a damaged message",
    async (here) => {
      const tab = newTab(here);

      tab.sayBytes(new Uint8Array([255]));
      await reacts(tab);
    },
  ],
  [
    "dragged a card",
    async (here, time) => {
      const tab = await joined(here, `P${time}`, { position: 1 });

      const fields = [{ name: "x", value: { kind: { case: "whole", value: 1 } } }] as const;

      tab.say({
        case: "drag",
        value: { objectId: `card ${time}`, fields: [...fields], nextEdit: 1 },
      });
      tab.say({
        case: "drag",
        value: { objectId: `other ${time}`, fields: [...fields], nextEdit: 1 },
      });
      tab.leaves();
      here.clock.pass(dragsMs);
      await setImmediate();
      here.clock.pass(dragsMs);
    },
  ],
  [
    "read nothing of what it missed",
    async (here, time) => {
      const tab = newTab(here);

      here.clients.set(`P${time}`, "ann");
      tab.isDeaf(true);
      tab.say({
        case: "hello",
        value: {
          protocol: 6,
          clientId: `P${time}`,
          historyId: "",
          position: 0,
          pass: "",
          page: new Uint8Array(16),
        },
      });
      await reacts(tab);
      tab.say({ case: "ping", value: {} });
      tab.leaves();
    },
  ],
  [
    "never said hello",
    async (here) => {
      const tab = newTab(here);

      await setImmediate();
      here.clock.pass(silenceMs);
      await reacts(tab);
    },
  ],
  [
    "came back on a new connection",
    async (here) => {
      await joined(here, "P");
    },
  ],
  [
    "does not take a message",
    async (here) => {
      const tab = newTab(here);

      tab.breaks();
      tab.say({
        case: "hello",
        value: {
          protocol: 6,
          clientId: "",
          historyId: "",
          position: 0,
          pass: "",
          page: new Uint8Array(16),
        },
      });
      await reacts(tab);
    },
  ],
])("an open room keeps nothing of a page that %s", async (_, visit) => {
  const here = openWorld();

  const ann = await joined(here, "A");

  ann.edit(card);
  await hears(ann, "A1 saved");
  expect(await staysEachTime(here, visit), "objects for each page").toBe(0);
  expect(here.rooms.state("canvas")).toBe("serving");
});

test("a server keeps nothing of a stranger who leaves without a hello", async () => {
  const here = openWorld({
    passes: { secrets: [secret], watches: true, reach: "this_computer" },
  });

  const stays = await staysEachTime(here, async () => {
    const stranger = newTab(here, null);

    await settle();
    stranger.leaves();
    await settle();
  });

  expect(stays, "objects for each stranger").toBe(0);
});

const eachEdit = 5;

test("an open room keeps only the edit of a page that left while it was stored", async () => {
  const stays = await staysEachTime(openWorld(), async (here, time) => {
    const tab = await joined(here, "P", { position: time });

    tab.edit(edit(`P${time + 1}/x`, "ann", [create(`card ${time}`)]));
    tab.leaves();
    await setImmediate();
  });

  expect(stays, "objects for each page").toBe(eachEdit);
});

const byName = () => ({ sender: { id: "ann" } });

const signedFor = ({ clock }: World) => ({
  getPass: (at: Reached): Promise<string> =>
    signPass({
      ...{ secrets: [secret], canvas: "canvas", ...at, can: permissions, now: clock.now() },
      person: { id: "ann", name: "Ann" },
    }),
});

test.each([
  ["whom the host names", byName],
  ["for whom the host signs", signedFor],
])(
  "while the journal says nothing, an open room forgets the connection of each page that left, %s",
  async (_, who) => {
    let messages = 0;

    class Page {
      readonly send = () => {
        messages += 1;
      };

      readonly close = () => {};
    }

    const poison = edit("A1/x", "ann", [create("poison")]);

    const here = openWorld({
      passes: { secrets: [secret], watches: true, reach: "this_computer" },
      openCore: () =>
        trappingCore(
          (kind) =>
            kind.case === "decide" &&
            kind.value.proposals.some(({ edit: { clientId } }) => clientId === "A"),
        ),
    });

    const first = await joined(here, "A");

    first.edit(poison);
    await hears(first, "reconnect");

    const comes = async (client: string, proposal: Proposal) => {
      const seat = here.rooms.join("canvas", Object.assign(new Page(), who(here)));

      const say = (kind: ClientMessageKind) => {
        const message = encodeClientMessage({ kind, oldestOpenEdit: 1 });

        seat.receive(message.ok ? message.bytes : new Uint8Array());
      };

      const before = messages;

      here.clients.set(client, "ann");
      say({
        case: "hello",
        value: {
          protocol: 6,
          clientId: client,
          historyId: "history",
          position: 0,
          pass: "",
          page: new Uint8Array(16),
        },
      });
      await becomes(() => messages > before, true);
      say({ case: "edit", value: named(proposal.edit) });
      await settle();
      seat.leave();
    };

    const silent = Promise.withResolvers<undefined>();

    here.confirm(async (really) => {
      await silent.promise;

      return really();
    });
    await comes("A", poison);
    expect(here.questions(), "the room asks before it refuses again").toBe(1);
    await comes("B", edit("B1/x", "ann", [create("card")]));
    await setImmediate();
    expect(queryObjects(Page, { format: "count" }), "connections of pages that left").toBe(0);
    silent.resolve(undefined);
  },
);

test("an open room keeps nothing of a wait between two attempts", async () => {
  const here = openWorld();
  const ann = await joined(here, "A");
  const failed: Answer = { tag: "failed", reason: "unavailable" };
  const isWaiting = (): boolean => here.clock.sleeping().includes(patience.betweenMs);

  const stays = await staysEachTime(here, async (_, time) => {
    let isFailing = true;

    here.answer(async (batch, really) => (isFailing ? failed : really(batch)));
    ann.edit(edit(`A${time + 1}/x`, "ann", [create(`card ${time}`)]));
    await becomes(isWaiting, true);
    isFailing = false;
    here.clock.pass(patience.betweenMs);
    await hears(ann, `A${time + 1} saved`);
    ann.heard.length = 0;
    ann.savedAt.length = 0;
  });

  expect(stays, "objects for each edit, which stays in the log").toBe(eachEdit);
});

test.each<[string, Step]>([
  [
    "lost its claim",
    async (here, time) => {
      const canvas = `canvas ${time}`;

      here.answer(async () => ({ tag: "fenced", fence: 2 }));

      const tab = await joined(here, "A", { canvas });

      tab.edit(card);
      await becomes(tab.connection, "closed");
      await becomes(() => here.rooms.state(canvas), "closed");
      await passesMs(here, 6000);
    },
  ],
  [
    "did not open",
    async (here, time) => {
      here.beforeClaim(async () => {
        throw new Error("the database does not answer");
      });

      const tab = newTab(here, "ann", `canvas ${time}`);

      await passesUntil(here, () => tab.connection() === "closed");
    },
  ],
])("a server keeps nothing of a canvas whose room %s", async (_, visit) => {
  expect(await staysEachTime(openWorld(), visit), "objects for each canvas").toBe(0);
});

test("the cores of 20 canvases that nobody uses any more leave the memory", async () => {
  const cores = (): number => queryObjects(WebAssembly.Memory, { format: "count" });
  const here = openWorld();

  await setImmediate();

  const before = cores();

  for (let number = 0; number < 20; number += 1) {
    const canvas = `canvas ${number}`;
    const ann = await joined(here, "A", { canvas });

    ann.edit(card);
    await hears(ann, "A1 saved");
    ann.leaves();
  }

  await setImmediate();
  expect(cores() - before, "before the minute is over").toBe(20);
  await passesMs(here, unusedMs);
  await becomes(
    () => Array.from({ length: 20 }, (_, number) => here.rooms.state(`canvas ${number}`)),
    Array.from({ length: 20 }, () => "closed" as const),
  );
  await setImmediate();
  expect(cores() - before).toBe(0);
});
