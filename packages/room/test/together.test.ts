import { expect, onTestFinished, test } from "vite-plus/test";

import { type Client, type Kept, openClient } from "../../client/src/client.ts";
import { newDevice, type TestDevice } from "../../client/test/harness.ts";
import { create, newCore, readEntries, set } from "../../core/test/words.ts";
import {
  becomes,
  type Damage,
  damagedCore,
  openWorld,
  settle,
  trappingCore,
  type World,
} from "./harness.ts";

type Person = { client: Client; device: TestDevice; dials: () => number };

async function arrives(here: World, author: string, kept?: Kept): Promise<Person> {
  const device = newDevice(kept);
  let dials = 0;

  const client = await openClient(
    {
      ...{ openCore: newCore, device, clock: here.clock },
      connect: ({ opened, received, closed }) => {
        const seat = here.rooms.join("canvas", {
          sender: { id: author },
          send: (bytes) => {
            queueMicrotask(() => {
              received(bytes);
            });
          },
          close: () => {
            queueMicrotask(closed);
          },
        });

        dials += 1;
        queueMicrotask(opened);

        return { send: seat.receive, close: seat.leave };
      },
      digest: async (content) =>
        new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(content))),
      random: () => 0.5,
      report: () => {},
    },
    () => {},
  );

  onTestFinished(() => client.close());
  await becomes(() => client.picture().connection, "live");

  return { client, device, dials: () => dials };
}

const endsOf = (client: Client): Array<string> =>
  client.picture().list.map(({ key, state }) => `${key.split("/").at(-1)} ${state}`);

const never = async () => false;

async function passes(here: World, ms: number, isOver = never): Promise<void> {
  for (let passed = 0; passed < ms && !(await isOver()); passed += 100) {
    here.clock.pass(100);
    await settle();
  }
}

function savedBy(here: World, name: string): Array<number> {
  const entries = here.batches.flatMap((batch) => batch.entries);

  return readEntries(entries).flatMap(({ writers, kind }) =>
    writers[0]?.id === name && kind.case === "edit" ? [kind.value.number] : [],
  );
}

async function afterTrap(): Promise<{ here: World; ann: Person; bob: Person }> {
  const here = openWorld({
    openCore: () =>
      trappingCore(
        (kind) =>
          kind.case === "decide" &&
          kind.value.proposals.some(({ sender, edit }) => sender.id === "ann" && edit.number === 2),
      ),
  });

  const [ann, bob] = [await arrives(here, "ann"), await arrives(here, "bob")];

  await ann.client.add({ kind: "changes", changes: [create("card")] });
  await becomes(() => savedBy(here, "ann"), [1]);
  await ann.client.add({ kind: "changes", changes: [set("card", "x", 1)] });
  await ann.client.add({ kind: "changes", changes: [set("card", "y", 2)] });
  await becomes(() => here.problems.length, 1);
  await passes(here, 5000);

  return { here, ann, bob };
}

test("a page waits a minute after its trap, and then its next edit is saved after one new connection", async () => {
  const { here, ann, bob } = await afterTrap();
  const dials = ann.dials();

  expect(endsOf(ann.client), "soon after the trap").toEqual(["2 refused", "1 saved", "3 waiting"]);
  expect(ann.client.picture().isPaused, "the page waits by itself").toBe(true);
  await bob.client.add({ kind: "changes", changes: [set("card", "x", 3)] });
  await becomes(() => savedBy(here, "bob"), [1]);
  await passes(here, 54_900);
  expect(savedBy(here, "ann"), "just before the minute is over").toEqual([1]);
  await passes(here, 5000, async () => savedBy(here, "ann").length > 1);
  await passes(here, 1000);
  expect(savedBy(here, "ann"), "after the minute").toEqual([1, 3]);
  expect(endsOf(ann.client), "each edit has its end").toEqual(["2 refused", "1 saved", "3 saved"]);
  await passes(here, 60_000);
  expect(ann.dials() - dials, "new connections").toBe(1);
  expect(here.problems, "the times that the room stopped").toHaveLength(1);
});

test("a page that forgot the minute in a reload does not get its edit saved sooner, and does not lose it", async () => {
  const { here, ann } = await afterTrap();

  await ann.client.close();

  const again = await arrives(here, "ann", ann.device.kept);

  expect(again.client.picture().isPaused, "the page does not wait by itself").toBe(false);
  expect(endsOf(again.client), "after the reload").toEqual(["2 refused", "3 waiting"]);
  await passes(here, 54_900);
  expect(savedBy(here, "ann"), "just before the minute is over").toEqual([1]);
  expect(again.dials(), "it asked more than once").toBeGreaterThan(1);
  await passes(here, 20_000, async () => savedBy(here, "ann").length > 1);
  await passes(here, 1000);
  expect(savedBy(here, "ann"), "after the minute").toEqual([1, 3]);
  expect(endsOf(again.client), "each edit has its end").toEqual(["2 refused", "3 saved"]);
  expect(here.problems, "the times that the room stopped").toHaveLength(1);
});

test("an edit after the minute is not decided before an older one that the room dropped in it", async () => {
  const { here, ann } = await afterTrap();

  await ann.client.close();
  await passes(here, 5000);

  const again = await arrives(here, "ann", ann.device.kept);

  await passes(here, 45_000);
  await again.client.add({ kind: "changes", changes: [create("late")] });

  const dials = again.dials();

  await passes(here, 6000);
  await again.client.add({ kind: "changes", changes: [set("late", "x", 1)] });
  expect(again.dials(), "connections while the minute ended").toBe(dials);
  await passes(here, 20_000);
  expect(endsOf(again.client)).toEqual(["2 refused", "3 saved", "4 saved", "5 saved"]);
  expect(savedBy(here, "ann")).toEqual([1, 3, 4, 5]);
});

test.each(["another text", "unreadable"] as const)(
  "a page keeps its held edit, asks again about every 11 seconds, and saves it once the server is right: %s",
  async (kind) => {
    let damage: Damage = kind;

    const here = openWorld({
      openCore: () =>
        damagedCore(({ sender, edit }) =>
          sender.id === "ann" && edit.number === 2 ? damage : undefined,
        ),
    });

    const [ann, bob] = [await arrives(here, "ann"), await arrives(here, "bob")];

    await ann.client.add({ kind: "changes", changes: [create("card")] });
    await becomes(() => savedBy(here, "ann"), [1]);
    await passes(here, 1000);
    await ann.client.add({ kind: "changes", changes: [set("card", "text", "Мы вместе")] });
    await ann.client.add({ kind: "changes", changes: [set("card", "x", 1)] });
    await becomes(() => here.problems.length, 1);

    const dials = ann.dials();

    await bob.client.add({ kind: "changes", changes: [set("card", "y", 2)] });
    await passes(here, 55_000);
    expect(ann.dials() - dials, "new connections in 55 seconds").toBe(5);
    expect(savedBy(here, "ann"), "what is stored of Ann").toEqual([1]);
    expect(savedBy(here, "bob"), "what is stored of Bob").toEqual([1]);
    expect(endsOf(ann.client)).toEqual(["1 saved", "2 waiting", "3 waiting"]);
    expect(here.problems, "what the operator hears").toHaveLength(1);
    damage = undefined;
    await passes(here, 15_000);
    expect(savedBy(here, "ann"), "after the repair").toEqual([1, 2, 3]);
    expect(endsOf(ann.client)).toEqual(["1 saved", "2 saved", "3 saved"]);
  },
);
