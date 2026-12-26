import { expect, test } from "vite-plus/test";

import { set } from "../../core/test/words.ts";
import { settle } from "../../room/test/harness.ts";
import type { Kept } from "../src/client.ts";
import {
  card,
  entries,
  type Line,
  liveTab,
  newDevice,
  newPage,
  newTab,
  numberIn,
  type Store,
  reconnected,
  refused,
  sees,
  welcome,
  work,
  labelOf,
  madeAs,
  tellFound,
  notInLog,
  cannotTell,
} from "./harness.ts";

const move = work([set("card", "x", 64)]);

function greet(line: Line, clientId: string, historyId: string): void {
  line.tell(welcome(1, clientId, historyId));
  line.tell(entries(0, card));
}

const agesOf = ({
  client,
}: {
  client: Pick<Awaited<ReturnType<typeof newTab>>["client"], "picture">;
}) =>
  client.picture().list.map((item) => {
    if (item.state === "waiting" || item.state === "saved") {
      return `${labelOf(item.key)} ${item.state}`;
    }

    return `${labelOf(item.key)} ${item.state}${item.isFromBefore ? ", from before" : ""}`;
  });

test("the key that a page gives for new work is the one in its list", async () => {
  const { client } = await liveTab();
  const first = await client.add(move);

  expect(client.picture().list.map(({ key }) => key)).toEqual([first]);

  const second = await client.add(move);

  expect(client.picture().list.map(({ key }) => key)).toEqual([first, second]);
  expect(client.picture().list.map(({ work: asked }) => asked)).toEqual([move, move]);
});

test("the page says who it is for the server, once the server said it", async () => {
  const tab = await newTab();
  const line = await tab.line(0);

  expect(tab.client.picture().you).toBeUndefined();
  greet(line, "A", "history");
  await sees(() => tab.client.picture().you?.id, "ann");
  expect(tab.client.picture().you).toEqual({ id: "ann" });
  line.cut();
  await settle();
  expect(tab.client.picture().you, "without a connection").toEqual({ id: "ann" });
});

test("work that ended before a restore says so, and work after it does not", async () => {
  const device = newDevice();
  const tab = await liveTab(device);

  await tab.client.add(move);
  tab.server.tell(refused(1, "objectMissing"));
  await sees(() => agesOf(tab), ["A/1 refused"]);
  await tab.client.add(move);
  device.isFull = true;
  await expect(tab.client.add(move)).rejects.toThrow("the device did not keep");
  device.isFull = false;
  expect(agesOf(tab)).toEqual(["A/1 refused", "new/3 refused", "A/2 waiting"]);

  const next = await reconnected(tab);

  greet(next, "N", "restored");
  await sees(() => next.said.length, 3);
  tellFound(next, notInLog, cannotTell);
  await sees(
    () => agesOf(tab),
    ["A/1 refused, from before", "A/2 unknown, from before", "new/3 refused, from before"],
  );

  const key = await tab.client.add(move);

  next.tell({
    ...{ case: "answer" },
    value: {
      clientId: "N",
      editNumber: numberIn(key),
      outcome: { case: "forgotten", value: { upTo: 0 } },
    },
  });
  await sees(() => agesOf(tab).at(-2), `${labelOf(key)} refused`, "the one after the restore");
  await tab.client.close();

  const again = await newTab(device);

  greet(await again.line(0), "N", "restored");
  await sees(() => again.client.picture().connection, "live");
  expect(agesOf(again), "after a reload").toEqual([
    ...["A/1 refused, from before", "A/2 unknown, from before", `${labelOf(key)} refused`],
  ]);
});

const recordOf = (clientId: string, historyId: string): Kept => ({
  ...{ person: "ann", clientId, historyId, nextNumber: 2, unseen: [] },
  edits: [
    {
      edit: {
        clientId,
        number: 1,
        digest: new Uint8Array(32),
        changes: [set("card", "x", 1)],
        run: 0,
        countsIn: "",
        ...madeAs(clientId, 1),
      },
      state: "open",
    },
  ],
});

test("what a closed tab left says from which history it is", async () => {
  const store: Store = {
    records: new Map([
      ["one", recordOf("A", "history")],
      ["two", recordOf("B", "restored")],
    ]),
    locks: new Set(),
  };

  const page = await newPage(store);
  const line = await page.line(0);

  expect(agesOf(page), "before the server said who this is").toEqual([]);
  greet(line, "N", "restored");
  await sees(() => agesOf(page), ["A/1 left, from before", "B/1 left"]);
});

test("work with a history that nobody knows is not from before a restore", async () => {
  const record = recordOf("A", "history");

  const old: Kept = {
    ...{ ...record, edits: [] },
    unseen: record.edits.map(({ edit }) => ({ edit, how: { state: "unknown" }, historyId: "" })),
  };

  const tab = await newTab(newDevice(old));
  const line = await tab.line(0);

  await sees(() => agesOf(tab), ["A/1 unknown"]);
  greet(line, "A", "history");
  await sees(() => tab.client.picture().connection, "live");
  expect(agesOf(tab), "the record of an older page").toEqual(["A/1 unknown"]);

  const fresh = await newTab();
  const first = await fresh.line(0);

  await expect(fresh.client.add(move)).rejects.toThrow("the canvas has not loaded yet");
  greet(first, "B", "history");
  await sees(() => fresh.client.picture().connection, "live");
  expect(agesOf(fresh), "a click before the first welcome").toEqual(["new/1 refused"]);
});
