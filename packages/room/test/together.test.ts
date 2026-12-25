import { expect, onTestFinished, test } from "vite-plus/test";

import { type Client, openClient } from "../../client/src/client.ts";
import { newDevice } from "../../client/test/harness.ts";
import { create, newCore, readEntries, set } from "../../core/test/words.ts";
import { becomes, openWorld, settle, trappingCore, type World } from "./harness.ts";

async function arrives(here: World, author: string): Promise<Client> {
  const client = await openClient(
    {
      openCore: newCore,
      device: newDevice(),
      clock: here.clock,
      connect: ({ opened, received, closed }) => {
        const seat = here.rooms.join("canvas", {
          author,
          send: (bytes) => {
            queueMicrotask(() => {
              received(bytes);
            });
          },
          close: () => {
            queueMicrotask(closed);
          },
        });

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

  return client;
}

const endsOf = (client: Client): Array<string> =>
  client.picture().list.map(({ key, state }) => `${key.split("/").at(-1)} ${state}`);

const never = async () => false;

test("after a trap, a real client loses no edit, and its next one is saved after a minute", async () => {
  const here = openWorld({
    openCore: () =>
      trappingCore(
        (kind) =>
          kind.case === "decide" &&
          kind.value.proposals.some(({ author, edit }) => author.id === "ann" && edit.number === 2),
      ),
  });

  const [ann, bob] = [await arrives(here, "ann"), await arrives(here, "bob")];

  const savedBy = async (name: string): Promise<Array<number>> => {
    const reading = await here.journal.read("canvas", "history", 0);

    return readEntries(reading.tag === "entries" ? reading.entries.map(({ entry }) => entry) : [])
      .filter(({ author }) => author.id === name)
      .map(({ editNumber }) => editNumber);
  };

  const passes = async (ms: number, isOver: () => Promise<boolean>): Promise<number> => {
    let passed = 0;

    while (passed < ms && !(await isOver())) {
      here.clock.pass(100);
      passed += 100;
      await settle();
    }

    return passed;
  };

  await ann.change([create("card")]);
  await becomes(() => savedBy("ann"), [1]);
  await ann.change([set("card", "x", 1)]);
  await ann.change([set("card", "y", 2)]);
  await becomes(() => here.problems.length, 1);
  await passes(5000, never);
  expect(endsOf(ann), "soon after the trap").toEqual(["2 refused", "1 saved", "3 waiting"]);
  await bob.change([set("card", "x", 3)]);
  await becomes(() => savedBy("bob"), [1]);
  await passes(54_900, never);
  expect(await savedBy("ann"), "just before the minute is over").toEqual([1]);

  const later = await passes(20_000, async () => (await savedBy("ann")).length > 1);

  expect(await savedBy("ann"), `${later} ms after the minute`).toEqual([1, 3]);
  await passes(1000, never);
  expect(endsOf(ann), "the person hears of each edit").toEqual(["2 refused", "1 saved", "3 saved"]);
  expect(here.problems, "the times that the room stopped").toHaveLength(1);
});
