import type { ClientMessageKind, HoldGranted, ServerMessageKind } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { edit, set } from "../../core/test/words.ts";
import { clockMarginMs, holdMs } from "../../room/src/budget.ts";
import { newHolds as newRoomHolds } from "../../room/src/holds.ts";
import { newPending } from "../../room/src/pending.ts";
import { settle } from "../../room/test/harness.ts";
import { holdObjects, places, renewMs } from "../src/budget.ts";
import { newNow } from "../src/clock.ts";
import { type Client, openClient } from "../src/client.ts";
import {
  answer,
  card,
  entries,
  type Line,
  liveTab,
  newDevice,
  newWires,
  reconnected,
  sees,
  taken,
  welcome,
  work,
} from "./harness.ts";

const sayHold = (kind: ClientMessageKind): Array<string> => {
  if (kind.case === "edit") {
    return [`edit ${kind.value.number}`];
  }

  if (kind.case !== "hold") {
    return [];
  }

  const { grab, over, objectIds } = kind.value;

  return [over ? `over ${grab}` : `hold ${grab}: ${objectIds.join(" and ")}`];
};

function newEar({ said }: Line): () => Array<string> {
  let heard = 0;

  return () => {
    const news = said.slice(heard).flatMap(({ kind }) => sayHold(kind));

    heard = said.length;

    return news;
  };
}

const granted = (grab: number, lifeMs = holdMs): ServerMessageKind => ({
  case: "holdGranted",
  value: { grab, lifeMs },
});

const saved = (number: number) =>
  answer(number, { case: "saved", value: { position: number + 1 } });

const move = (client: Client, x = 1): Promise<string> => client.add(work([set("card", "x", x)]));

async function holding() {
  const tab = await liveTab();
  const hears = newEar(tab.server);
  const hold = tab.client.hold(["card"]);

  expect(hears()).toEqual(["hold 1: card"]);
  tab.server.tell(granted(1));
  await taken(tab);
  expect(hold.isGranted()).toBe(true);

  const pass = async (ms: number) => {
    tab.clock.pass(ms);
    await settle();
  };

  return { ...tab, hold, hears, pass };
}

test("a hold is asked for at once, renewed every second and over after it was let go", async () => {
  const { hold, hears, pass, server } = await holding();

  for (let second = 0; second < 6; second += 1) {
    await pass(renewMs);
    expect(hears(), `second ${second}`).toEqual(["hold 1: card"]);
    server.tell(granted(1));
    await settle();
    expect(hold.isGranted(), `second ${second}`).toBe(true);
  }

  hold.letGo();
  expect(hold.isGranted()).toBe(false);
  await settle();
  expect(hears()).toEqual(["over 1"]);
  hold.letGo();
  await pass(renewMs);
  await pass(renewMs);
  expect(hears(), "nothing is left to renew").toEqual([]);
});

test("a hold counts from the question, however late the answer comes", async () => {
  const tab = await liveTab();
  const hold = tab.client.hold(["card"]);

  tab.clock.pass(renewMs - 1);
  tab.server.tell(granted(1));
  await taken(tab);
  expect(hold.isGranted()).toBe(true);
  tab.clock.jump(1000 + holdMs - 1);
  expect(hold.isGranted(), "just before the end").toBe(true);
  tab.clock.jump(1000 + holdMs);
  expect(hold.isGranted(), "at the end").toBe(false);
});

test("an answer that comes after the life of its question grants nothing", async () => {
  const tab = await liveTab();
  const hold = tab.client.hold(["card"]);

  tab.clock.jump(1000 + holdMs);
  tab.server.tell(granted(1));
  await taken(tab);
  expect(hold.isGranted()).toBe(false);
});

test("a frozen tab does not believe in its old hold when it wakes up, and asks for a new one", async () => {
  const { clock, hold, hears, pass, server, ...tab } = await holding();

  clock.jump(clock.now() + 60_000);
  expect(clock.sleeping(), "no timer has rung yet").toContain(renewMs);
  expect(hold.isGranted()).toBe(false);
  await pass(renewMs);
  expect(hears()).toEqual(["hold 1: card"]);
  expect(hold.isGranted(), "before the answer").toBe(false);
  server.tell(granted(1));
  await taken(tab);
  expect(hold.isGranted()).toBe(true);
});

test("without an answer the page asks anew after 4 seconds, and a person can still edit", async () => {
  const tab = await liveTab();
  const hears = newEar(tab.server);
  const hold = tab.client.hold(["card"]);

  expect(hears()).toEqual(["hold 1: card"]);

  for (let second = 1; second < holdMs / renewMs; second += 1) {
    tab.clock.pass(renewMs);
    await settle();
  }

  expect(hears(), "while an answer can still come").toEqual([]);
  tab.clock.pass(renewMs);
  await settle();
  expect(hears()).toEqual(["over 1", "hold 2: card"]);
  await move(tab.client);
  expect(hears()).toEqual(["edit 1"]);
  tab.server.tell(granted(1));
  await taken(tab);
  expect(hold.isGranted(), "a late answer to the first question").toBe(false);
  tab.server.tell(granted(2));
  await taken(tab);
  expect(hold.isGranted()).toBe(true);
});

test("a hold ends behind the edit that was made before it, also in the same moment", async () => {
  const { client, hold, hears } = await holding();
  const added = move(client);

  hold.letGo();
  await added;
  await settle();
  expect(hears()).toEqual(["edit 1", "over 1"]);
});

test("while the last edit cannot leave, the page keeps the hold for it", async () => {
  const { client, hold, hears, pass, server } = await holding();
  const all = Array.from({ length: places.edits + 1 }, (_, index) => move(client, index));

  await Promise.all(all);
  expect(hears()).toHaveLength(places.edits);
  hold.letGo();
  await settle();
  expect(hears(), "one edit is still here").toEqual([]);
  await pass(renewMs);
  expect(hears()).toEqual(["hold 1: card"]);
  server.tell(saved(1));
  await taken({ client });
  await settle();
  expect(hears()).toEqual([`edit ${places.edits + 1}`, "over 1"]);
});

test("a connection that ends takes the hold with it, and the next one asks with a new number", async () => {
  const { hold, hears, ...tab } = await holding();

  tab.server.cut();
  expect(hold.isGranted()).toBe(false);

  const next = await reconnected(tab);
  const hearsNext = newEar(next);

  expect(hearsNext(), "before the welcome").toEqual([]);
  next.tell(welcome(1));
  await taken(tab);
  expect(hearsNext()).toEqual(["hold 2: card"]);
  next.tell(granted(2));
  await taken(tab);
  expect(hold.isGranted()).toBe(true);
  expect(hears(), "on the old line").toEqual([]);
});

test("what was let go without a connection is not asked for again", async () => {
  const { hold, ...tab } = await holding();

  tab.server.cut();
  hold.letGo();

  const next = await reconnected(tab);
  const hears = newEar(next);

  next.tell(welcome(1));
  await taken(tab);
  tab.clock.pass(renewMs);
  await settle();
  expect(hears()).toEqual([]);
});

test("a socket that breaks while a hold is renewed is replaced, and the next line asks again", async () => {
  const { hold, hears, pass, clock, ...tab } = await holding();

  clock.jump(clock.now() + holdMs);
  tab.server.isBroken = true;
  await pass(renewMs);
  expect(hold.isGranted()).toBe(false);
  expect(hears()).toEqual([]);
  tab.server.isBroken = false;

  const next = await reconnected({ ...tab, clock });
  const hearsNext = newEar(next);

  next.tell(welcome(1));
  await taken(tab);
  expect(hearsNext()).toEqual(["hold 2: card"]);
  expect(tab.problems.map(String)).toEqual([
    expect.stringContaining("the tab cannot ask for a hold"),
  ]);
});

test.for([
  { name: "granted", isGranted: true, before: ["hold 1: card"], renewals: 1 },
  { name: "not granted", isGranted: false, before: ["hold 1: card"], renewals: 0 },
])(
  "a $name hold that waits for its last edit takes no new number, however long that is",
  async ({ isGranted, before, renewals }) => {
    const tab = await liveTab();
    const hears = newEar(tab.server);
    const hold = tab.client.hold(["card"]);

    if (isGranted) {
      tab.server.tell(granted(1));
      await taken(tab);
    }

    expect(hears()).toEqual(before);

    const all = Array.from({ length: places.edits + 1 }, (_, index) => move(tab.client, index));

    await Promise.all(all);
    hold.letGo();
    await settle();
    hears();

    for (let second = 0; second < 6; second += 1) {
      tab.clock.pass(renewMs);
      await settle();
    }

    expect(hears()).toEqual(Array.from({ length: renewals }, () => "hold 1: card"));
    tab.server.tell(saved(1));
    await taken(tab);
    await settle();
    expect(hears()).toEqual([`edit ${places.edits + 1}`, "over 1"]);
  },
);

const agentsEdit = edit("B1/x", "bot 2/ann", [set("card", "x", 1)]);

function newSlowRoom(
  tab: Awaited<ReturnType<typeof liveTab>>,
  trip: number,
  look: (ids: ReadonlyArray<string>) => void,
) {
  const room = newRoomHolds(
    {
      ...{ steady: tab.clock.now, leftMs: () => Infinity, marginMs: clockMarginMs },
      mayHold: () => true,
    },
    newPending(),
  );

  const grants = new Map<number, HoldGranted>();
  const connection = {};
  let onWay: Array<{ at: number; arrive: () => void }> = [];
  let read = tab.server.said.length;

  const later = (arrive: () => void) => {
    onWay.push({ at: tab.clock.now() + trip / 2, arrive });
  };

  const tell = (grant: HoldGranted) => {
    if (!grants.has(grant.grab)) {
      later(() => {
        const value = grants.get(grant.grab) ?? grant;

        grants.delete(grant.grab);
        tab.server.tell({ case: "holdGranted", value });
      });
    }

    grants.set(grant.grab, grant);
  };

  const tries = () => {
    look(room.opened([agentsEdit]).ids);
    room.closed();
  };

  return {
    pass: async (ms: number) => {
      for (const { kind } of tab.server.said.slice(read)) {
        if (kind.case === "hold") {
          later(() => {
            room.ask(connection, { client: "A", sender: { id: "ann" }, tell }, kind.value);
          });
        }
      }

      read = tab.server.said.length;
      tab.clock.pass(ms);

      const isHere = ({ at }: { at: number }) => at <= tab.clock.now();
      const here = onWay.filter(isHere);

      onWay = onWay.filter((each) => !isHere(each));

      tries();

      for (const { arrive } of here) {
        arrive();
        tries();
      }

      await settle();
    },
  };
}

test.for([
  { trip: 100, isAlwaysGranted: true },
  { trip: 1500, isAlwaysGranted: true },
  { trip: 3000, isAlwaysGranted: false },
  { trip: 3500, isAlwaysGranted: false },
])(
  "the room keeps agents away while each round trip takes $trip ms",
  async ({ trip, isAlwaysGranted }) => {
    const tab = await liveTab();
    const seen: Array<boolean> = [];

    const room = newSlowRoom(tab, trip, (ids) => {
      seen.push(ids.includes("card"));
    });

    tab.client.hold(["other"]);
    await room.pass(450);

    const hold = tab.client.hold(["card"]);

    for (let ms = 0; !hold.isGranted(); ms += 50) {
      expect(ms, "the first grant").toBeLessThan(trip + 100);
      await room.pass(50);
    }

    seen.length = 0;

    for (let ms = 0; ms < 20_000; ms += 50) {
      await room.pass(50);
      expect(seen, `after ${ms} ms`).not.toContain(false);
      expect(hold.isGranted() || !isAlwaysGranted, `the page after ${ms} ms`).toBe(true);
    }
  },
);

test("a hold that is granted late is renewed until the last edit has left", async () => {
  const { client, clock, server } = await liveTab();
  const hears = newEar(server);
  const hold = client.hold(["card"]);

  await Promise.all(Array.from({ length: places.edits + 1 }, (_, index) => move(client, index)));
  hold.letGo();
  await settle();
  hears();
  clock.jump(clock.now() + holdMs);
  server.tell(granted(1));
  await taken({ client });
  expect(hears()).toEqual(["hold 1: card"]);
  server.tell(granted(1));
  await taken({ client });
  clock.pass(renewMs);
  await settle();
  expect(hears()).toEqual(["hold 1: card"]);
});

test("two hands are two holds, and each ends alone", async () => {
  const { client, hold, hears, server, ...tab } = await holding();
  const other = client.hold(["other", "third", "other"]);

  expect(hears()).toEqual(["hold 2: other and third"]);
  server.tell(granted(2));
  await taken({ client });
  hold.letGo();
  await settle();
  expect(hears()).toEqual(["over 1"]);
  expect([hold.isGranted(), other.isGranted()]).toEqual([false, true]);
  expect(tab.problems).toEqual([]);
});

test.for([0, holdObjects + 1])("nobody asks for %d nodes, and nothing breaks", async (count) => {
  const tab = await liveTab();
  const hears = newEar(tab.server);
  const hold = tab.client.hold(Array.from({ length: count }, (_, index) => `card ${index}`));

  tab.clock.pass(renewMs);
  await settle();
  hold.letGo();
  await settle();
  expect(hears()).toEqual([]);
  expect(hold.isGranted()).toBe(false);
  expect(tab.problems).toEqual([]);
});

async function inSight() {
  const { tab, ...wires } = newWires(newDevice());
  const listeners: Array<(isInSight: boolean) => void> = [];
  const watchers: Array<() => void> = [];
  let stops = 0;

  const client = await openClient(
    {
      ...tab,
      watchSight: (hear) => {
        listeners.push(hear);
        hear(true);

        return () => {
          stops += 1;
        };
      },
    },
    () => {
      for (const watch of watchers) {
        watch();
      }
    },
  );

  const server = await wires.line(0);

  server.tell(welcome(1));
  server.tell(entries(0, card));
  await taken({ client });

  const see = (isInSight: boolean) => {
    for (const hear of listeners) {
      hear(isInSight);
    }
  };

  return { ...wires, client, server, watchers, see, stops: () => stops };
}

test("a tab that nobody sees lets go, and holds again when it is back", async () => {
  const { client, server, clock, see, stops, watchers } = await inSight();
  const hears = newEar(server);
  const hold = client.hold(["card"]);

  server.tell(granted(1));
  await taken({ client });

  const added = move(client);
  const seen: Array<boolean> = [];

  watchers.push(() => seen.push(hold.isGranted()));
  see(false);
  await added;
  await settle();
  expect(hears()).toEqual(["hold 1: card", "edit 1", "over 1"]);
  expect(hold.isGranted()).toBe(false);
  expect(seen.at(-1), "what the page heard last").toBe(false);
  clock.pass(renewMs);
  await settle();
  expect(hears(), "while nobody sees it").toEqual([]);

  const later = client.hold(["other"]);

  expect(hears(), "a hand in a hidden tab").toEqual([]);
  see(true);
  expect(hears()).toEqual(["hold 2: card", "hold 3: other"]);
  server.tell(granted(2));
  await taken({ client });
  expect([hold.isGranted(), later.isGranted()]).toEqual([true, false]);
  see(false);
  hold.letGo();
  later.letGo();
  await settle();
  hears();
  see(true);
  expect(hears(), "nothing is in the hand any more").toEqual([]);
  await client.close();
  expect(stops()).toBe(1);
});

test("the page hears when a hold begins and when it is gone", async () => {
  const tab = await liveTab();
  const hold = tab.client.hold(["card"]);
  const seen: Array<boolean> = [];

  tab.watchers.push(() => {
    if (seen.at(-1) !== hold.isGranted()) {
      seen.push(hold.isGranted());
    }
  });
  tab.server.tell(granted(1));
  await sees(() => seen, [true]);
  tab.server.cut();
  await sees(() => seen, [true, false]);
});

test("the clock counts right when it is asked often", () => {
  let real = 0;

  const now = newNow(
    () => real,
    () => Math.floor(real),
  );

  for (let index = 0; index < 6000; index += 1) {
    real += 1 / 6;
    now();
  }

  expect(now()).toBeCloseTo(1000);
});

test("the clock counts the sleep of the computer, and never goes back", () => {
  let [awake, wall] = [100, 5000];

  const now = newNow(
    () => awake,
    () => wall,
  );

  const start = now();

  [awake, wall] = [110, 5010];
  expect(now() - start).toBe(10);
  [awake, wall] = [120, 9010];
  expect(now() - start, "the computer slept").toBe(4010);
  [awake, wall] = [130, 1000];
  expect(now() - start, "somebody set the clock back").toBe(4020);
});
