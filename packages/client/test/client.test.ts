import { deflateRawSync } from "node:zlib";

import { CoreTrapped } from "@sanguine.build/core";
import {
  encodeServerMessage,
  maxBytes,
  RefusalReason,
  type ServerMessageKind,
} from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test } from "vite-plus/test";

import {
  bytesOf,
  create,
  created,
  digestOf,
  entry,
  fieldSet,
  newCore,
  set,
  withEdit,
} from "../../core/test/words.ts";
import { newClock, settle } from "../../room/test/harness.ts";
import { patience } from "../src/budget.ts";
import { openClient } from "../src/client.ts";
import {
  answer,
  card,
  digestIn,
  edit,
  entries,
  liveTab,
  newDevice,
  newTab,
  openEdits,
  refused,
  type Line,
  type TestDevice,
  unseen,
  welcome,
  sees,
  wordsOf,
  work,
  keyFor,
  madeAs,
  labelOf,
  tellFound,
  notInLog,
  cannotTell,
  clientOn,
  sentOn,
  signed,
} from "./harness.ts";

function compressed(kind: ServerMessageKind): ServerMessageKind {
  const message = encodeServerMessage({ kind });

  if (!message.ok) {
    throw new Error(`the test made a wrong message: ${message.refusal.field}`);
  }

  return {
    case: "compressed",
    value: { size: message.bytes.length, deflate: new Uint8Array(deflateRawSync(message.bytes)) },
  };
}

test("a new client asks for an id, and changes nothing before it has one", async () => {
  const tab = await newTab();

  await expect(tab.client.add(work([create("card")]))).rejects.toThrow("has not loaded yet");

  const line = await tab.line(0);

  expect(line.said).toEqual([
    {
      oldestOpenEdit: 1,
      kind: {
        case: "hello",
        value: { protocol: 6, clientId: "", historyId: "", position: 0, pass: "", page: tab.page },
      },
    },
  ]);
  line.tell(welcome());
  await settle();
  expect(tab.client.picture().connection).toBe("live");
  expect(tab.device.kept).toMatchObject({ clientId: "A", historyId: "history", nextNumber: 1 });
});

test("an edit shows at once, and the device marks it as sent before it is sent", async () => {
  const { client, device, shows } = await liveTab();

  device.events.length = 0;
  expect(await client.add(work([set("card", "x", 64)]))).toBe(keyFor("A/1"));
  expect(device.events).toEqual([
    "kept 1 open and nothing unseen",
    "kept 1 sent and nothing unseen",
    "sent 1",
  ]);
  expect(shows()).toEqual({ card: { x: 64 } });
  expect(edit(client, 1)).toEqual({ state: "sent" });
});

test("an edit is saved only when the server says so, and stays until its entry loads", async () => {
  const { client, device, server, shows } = await liveTab();

  await client.add(work([set("card", "x", 64)]));
  server.tell(entries(1, bytesOf(entry("B1/x", "bot", [fieldSet("card", "x", 9, 0, "ann")]))));
  await settle();
  expect(edit(client, 1)).toEqual({ state: "sent" });
  expect(shows()).toEqual({ card: { x: 64 } });
  device.events.length = 0;
  server.tell(answer(1, { case: "saved", value: { position: 3 } }));
  await settle();
  expect(device.events, "what the device has").toEqual(["kept 1 saved and nothing unseen"]);
  expect(edit(client, 1)).toEqual({ state: "saved" });
  expect(openEdits(client)).toEqual([1]);
  expect(shows()).toEqual({ card: { x: 64 } });

  const mine = bytesOf(
    withEdit(entry("A1/x", "ann", [fieldSet("card", "x", 64, 9, "bot")]), {
      digest: digestIn(server),
    }),
  );

  const byBot = bytesOf(entry("B2/x", "bot", [fieldSet("card", "x", 7, 64, "ann")]));

  server.tell(entries(2, mine, byBot));
  await settle();
  expect(edit(client, 1)).toEqual({ state: "saved", position: 3 });
  expect(openEdits(client)).toEqual([]);
  expect(shows()).toEqual({ card: { x: 7 } });
});

test("nobody hears how an edit ended before the device has it", async () => {
  const { client, device, server, shows } = await liveTab();

  await client.add(work([set("card", "x", 64)]));
  await client.add(work([set("card", "y", 1)]));

  const mine = bytesOf(
    withEdit(entry("A1/x", "ann", [fieldSet("card", "x", 64, 0, "ann")]), {
      digest: digestIn(server),
    }),
  );

  for (const [number, message, end] of [
    [1, entries(1, mine), { state: "saved", position: 2 }],
    [2, refused(2, "unavailable"), { state: "refused", reason: RefusalReason.unavailable }],
  ] as const) {
    const kept = Promise.withResolvers<void>();

    device.slow = kept.promise;
    server.tell(message);
    await settle();
    expect(edit(client, number), "heard before the device has it").toEqual({ state: "sent" });
    expect(shows()).toEqual({ card: { x: 64, y: 1 } });
    kept.resolve();
    await settle();
    expect(edit(client, number)).toEqual(end);
  }

  expect(shows()).toEqual({ card: { x: 64 } });
});

test("an edit is sent only after the device has written that it is sent", async () => {
  const { client, device, server } = await liveTab();
  const first = Promise.withResolvers<void>();
  const second = Promise.withResolvers<void>();

  device.slow = first.promise;
  device.asked = 0;

  const change = client.add(work([set("card", "x", 64)]));

  while (device.asked === 0) {
    await settle();
  }

  device.slow = second.promise;
  first.resolve();
  await settle();
  expect(device.kept?.edits, "what the device has").toMatchObject([{ state: "open" }]);
  expect(wordsOf(server), "sent before the device has it").toEqual(["hello"]);
  second.resolve();
  await change;
  expect(device.kept?.edits).toMatchObject([{ state: "sent" }]);
  expect(wordsOf(server)).toEqual(["hello", "edit 1"]);
});

test("a tab is live only when its picture has the newest entry", async () => {
  const first = await liveTab();

  await first.client.add(work([set("card", "x", 64)]));
  await first.client.close();

  const { client, device, line, shows } = await newTab(newDevice(first.device.kept));
  const server = await line(0);
  const kept = Promise.withResolvers<void>();

  server.tell(welcome(2));
  await settle();
  device.slow = kept.promise;
  server.tell(entries(0, card, mineIn(first.server, 64)));
  await settle();
  expect([client.picture().connection, shows()]).toEqual(["hello", {}]);
  kept.resolve();
  await settle();
  expect([client.picture().connection, shows()]).toEqual(["live", { card: { x: 64 } }]);
});

const byAnother = bytesOf(entry("A1/y", "ann", [fieldSet("card", "x", 9, 0, "ann")]));

test.for<{
  how: string;
  says: Array<ServerMessageKind>;
  thenSays: Array<ServerMessageKind>;
  ends: [string, number];
}>([
  {
    how: "a refusal",
    says: [refused(1, "tooLarge")],
    thenSays: [welcome(1), entries(0, card)],
    ends: ["refused", 0],
  },
  {
    how: "a stop of the server's core",
    says: [refused(1, "trapped")],
    thenSays: [welcome(1), entries(0, card)],
    ends: ["refused", 0],
  },
  {
    how: "a number that another edit took",
    says: [refused(1, "numberReused")],
    thenSays: [welcome(1, "Z"), entries(0, card)],
    ends: ["sent", 64],
  },
  {
    how: "the entry of another edit",
    says: [entries(1, byAnother)],
    thenSays: [welcome(2, "Z"), entries(0, card), entries(1, byAnother)],
    ends: ["sent", 64],
  },
  {
    how: "another client id",
    says: [welcome(1, "Z")],
    thenSays: [welcome(1, "Z"), entries(0, card)],
    ends: ["sent", 64],
  },
])("an edit and its picture end together without a core, by $how", async (row) => {
  const lost = new Set<object>();
  const cores: Array<object> = [];

  const { client, clock, server, lines, shows, watchers } = await liveTab(newDevice(), async () => {
    const core = await newCore();

    const step = (input: Uint8Array) => {
      if (lost.has(step)) {
        throw new CoreTrapped("planted");
      }

      return core.step(input);
    };

    cores.push(step);

    return { ...core, step };
  });

  const sights = new Set<string>();
  const look = () => `${edit(client, 1)?.state} with x at ${shows()["card"]?.["x"]}`;

  await client.add(work([set("card", "x", 64)]));
  watchers.push(() => sights.add(look()));

  for (const core of cores) {
    lost.add(core);
  }

  for (const message of row.says) {
    server.tell(message);
    await settle();
  }

  sights.add(look());

  for (let round = 0; round < 3 && edit(client, 1)?.state === "sent"; round += 1) {
    clock.pass(patience.longestPauseMs);
    await settle();

    for (const message of row.thenSays) {
      lines.at(-1)?.tell(message);
      await settle();
    }
  }

  const [end, x] = row.ends;

  expect(look()).toBe(`${end} with x at ${x}`);
  expect([...sights].toSorted()).toEqual(
    [...new Set(["sent with x at 64", `${end} with x at ${x}`])].toSorted(),
  );
});

test("a tab that loads again keeps its picture until the new one is complete", async () => {
  const { client, clock, device, server, line, shows } = await liveTab();
  const second = bytesOf(entry("S2/s", "ann", [created("other", { x: 5 })]));
  const third = bytesOf(entry("S3/s", "ann", [fieldSet("other", "x", 6, 5, "ann")]));

  server.tell(entries(1, second));
  await client.add(work([set("card", "y", 1)]));
  device.isFull = true;
  server.tell(refused(1, "unavailable"));
  await settle();
  await expect(client.add(work([set("card", "z", 3)]))).rejects.toThrow("the device did not keep");
  expect(edit(client, 1), "an end that the device does not have").toEqual({ state: "sent" });
  expect(server.state, "a full device alone").toBe("open");
  server.tell(entries(9, card));
  await settle();
  device.isFull = false;
  expect(server.state, "after a gap in the log").toBe("closed");
  expect(shows(), "the picture after a full device").toEqual({
    card: { x: 0, y: 1 },
    other: { x: 5 },
  });
  clock.pass(patience.longestPauseMs);

  const again = await line(1);

  again.tell(welcome(3));
  await settle();
  expect(shows(), "the picture before the log").toEqual({ card: { x: 0 }, other: { x: 5 } });
  await client.add(work([set("card", "z", 2)]));
  again.tell(entries(0, card));
  await settle();
  expect(client.picture().connection).toBe("hello");
  expect(shows(), "the picture with a part of the log").toEqual({
    card: { x: 0, z: 2 },
    other: { x: 5 },
  });
  again.tell(entries(1, second, third));
  await settle();
  expect(client.picture().connection).toBe("live");
  expect(shows()).toEqual({ card: { x: 0, z: 2 }, other: { x: 6 } });
});

test("a shorter history takes the place of the picture, also after a gap", async () => {
  const { clock, server, line, shows } = await liveTab();

  server.tell(entries(1, bytesOf(entry("S2/s", "ann", [created("other")]))));
  await settle();
  server.cut();
  clock.pass(patience.longestPauseMs);

  const again = await line(1);

  again.tell(welcome(1, "A", "restored"));
  again.tell(entries(7, card));
  await settle();
  expect(again.state).toBe("closed");
  clock.pass(patience.longestPauseMs);

  const last = await line(2);

  last.tell(welcome(1, "A", "restored"));
  last.tell(entries(0, card));
  await settle();
  expect(shows()).toEqual({ card: { x: 0 } });
});

test("a refused edit leaves the picture at once, and one with a reused number stays", async () => {
  const { client, server, shows } = await liveTab();

  await client.add(work([set("card", "x", 64)]));
  await client.add(work([set("card", "y", 1)]));
  server.tell(refused(1, "unavailable"));
  await settle();
  expect(edit(client, 1)).toEqual({ state: "refused", reason: RefusalReason.unavailable });
  expect(shows()).toEqual({ card: { x: 0, y: 1 } });
  server.tell(refused(2, "numberReused"));
  await settle();
  expect(edit(client, 2)).toEqual({ state: "sent" });
  expect(shows()).toEqual({ card: { x: 0, y: 1 } });
});

test("an edit whose number another edit took goes out again under a new client id", async () => {
  const { client, line, server, shows } = await liveTab();

  await client.add(work([set("card", "x", 64)]));
  server.tell(entries(1, bytesOf(entry("A1/y", "ann", [fieldSet("card", "x", 9, 0, "ann")]))));
  await settle();
  expect(edit(client, 1)).toEqual({ state: "sent" });

  const again = await line(1);

  expect(clientOn(again), "it asks for a new id").toBe("");
  again.tell(welcome(2, "Z"));
  await settle();

  expect(sentOn(again)).toEqual(
    sentOn(server).map((own) => ({ ...own, clientId: "Z", number: 1 })),
  );
  expect(shows()).toEqual({ card: { x: 64 } });
});

test("the person can drop an edit only when the device takes that", async () => {
  const { client, device, server } = await liveTab();

  await client.add(work([set("card", "x", 64)]));
  await client.add(work([set("card", "x", 128)]));
  server.tell(refused(1, "unavailable"));
  server.tell(refused(2, "unavailable"));
  await settle();
  await client.close();

  const again = await newTab(newDevice(device.kept));

  again.device.isFull = true;
  await expect(again.client.seen(keyFor("A/1"))).rejects.toThrow("did not take the change");
  expect(unseen(again.client)).toHaveLength(2);
  again.device.isFull = false;
  await again.client.seen(keyFor("A/1"));
  expect(unseen(again.client)).toMatchObject([{ key: keyFor("A/2") }]);
  expect(again.device.kept?.unseen).toMatchObject([{ edit: { number: 2 } }]);
});

test("an edit that is dropped and sent again at once keeps its id", async () => {
  const { client, device, server } = await liveTab();
  const written = Promise.withResolvers<void>();

  onTestFinished(() => {
    written.resolve();
  });
  await client.add(work([set("card", "x", 64)]));
  server.tell(refused(1, "unavailable"));
  await settle();
  device.slow = written.promise;

  const dropped = client.seen(keyFor("A/1"));

  await settle();
  expect(unseen(client), "the list has it until the device took the change").toHaveLength(1);

  const again = client.add(work([set("card", "x", 64)]), keyFor("A/1"));

  written.resolve();
  await dropped;
  expect(await again).toBe(keyFor("A/1"));
  await settle();

  const [one, other] = sentOn(server);

  expect(other).toEqual({ ...one, number: 2 });
});

test("a device from a backup gets a new client id before it gives out a number again", async () => {
  const backup = newDevice({
    ...{ person: "ann", clientId: "A", historyId: "history", nextNumber: 3 },
    ...{ edits: [], unseen: [] },
  });

  const tab = await newTab(backup);
  const server = await tab.line(0);

  server.tell(welcome(2));
  server.tell(
    entries(0, card, bytesOf(entry("A3/x", "ann", [fieldSet("card", "x", 5, 0, "ann")]))),
  );
  await settle();
  expect(tab.shows()).toEqual({ card: { x: 5 } });

  const again = await tab.line(1);

  expect(clientOn(again)).toBe("");
  expect(again.said[0]?.oldestOpenEdit, "the new client has nothing yet").toBe(1);
  await tab.client.add(work([set("card", "x", 64)]));
  expect(tab.shows()).toEqual({ card: { x: 64 } });
  expect(sentOn(server)).toEqual([]);
  again.tell(welcome(2, "Z"));
  await settle();
  expect(sentOn(again)).toMatchObject([{ clientId: "Z", number: 1 }]);
  expect(tab.shows()).toEqual({ card: { x: 64 } });
});

test("an entry outranks a refusal that the device remembers, but only for the same edit", async () => {
  const mine = entry("A1/x", "ann", [fieldSet("card", "x", 9, 0, "ann")]);
  const refusal = { state: "refused", reason: RefusalReason.objectMissing } as const;

  const refusedEdit = (clientId: string, number: number, digest: Uint8Array) => ({
    ...{ how: refusal, historyId: "history" },
    edit: {
      clientId,
      number,
      digest,
      changes: [set("card", "x", 9)],
      run: 0,
      countsIn: "",
      ...madeAs(clientId, number),
    },
  });

  const { client, device, line } = await newTab(
    newDevice({
      ...{ person: "ann", clientId: "A", historyId: "history", nextNumber: 4, edits: [] },
      unseen: [
        refusedEdit("A", 1, digestOf("x")),
        refusedEdit("A", 2, new Uint8Array(32).fill(1)),
        refusedEdit("B", 1, new Uint8Array(32).fill(2)),
      ],
    }),
  );

  const server = await line(0);

  server.tell(welcome(3));
  server.tell(
    entries(
      ...[0, card, bytesOf(mine)],
      bytesOf(entry("A2/x", "ann", [fieldSet("card", "x", 8, 9, "ann")])),
    ),
  );
  await settle();
  expect(client.picture().list.map(({ key, state }) => `${labelOf(key)} ${state}`)).toEqual([
    "A/2 refused",
    "B/1 refused",
    "A/1 saved",
  ]);
  expect(client.picture().list.at(-1)).toMatchObject({ key: keyFor("A/1"), position: 2 });
  expect(device.kept?.unseen.map(({ edit }) => `${edit.clientId}/${edit.number}`)).toEqual([
    ...["A/2", "B/1"],
  ]);
});

test("an edit that was saved is not sent again, also when the device did not keep the last try", async () => {
  const changes = [set("card", "x", 9)];

  const edit = await signed({
    ...{ clientId: "A", number: 1, digest: new Uint8Array(32), changes, run: 0, countsIn: "" },
    ...madeAs("A", 1),
  });

  const mine = withEdit(entry("A1/x", "ann", [fieldSet("card", "x", 9, 0, "ann")]), {
    digest: edit.digest,
  });

  const { client, device, line } = await newTab(
    newDevice({
      ...{ person: "ann", clientId: "A", historyId: "history", nextNumber: 2, edits: [] },
      unseen: [
        {
          how: { state: "refused", reason: RefusalReason.unavailable },
          historyId: "history",
          edit,
        },
      ],
    }),
  );

  const server = await line(0);

  server.tell(welcome(1));
  server.tell(entries(0, card));
  await settle();
  device.isFull = true;
  await expect(client.add(work(changes), keyFor("A/1"))).rejects.toThrow("the device did not keep");
  device.isFull = false;
  server.tell(entries(1, bytesOf(mine)));
  await settle();
  expect(client.picture().list).toMatchObject([{ key: keyFor("A/1"), state: "saved" }]);
  expect(await client.add(work(changes), keyFor("A/1"))).toBe(keyFor("A/1"));
  expect(client.picture().list).toMatchObject([{ key: keyFor("A/1"), state: "saved" }]);
  expect(wordsOf(server)).toEqual(["hello", "question"]);
});

test("a server that stops before the newest entry is left, but not while entries arrive", async () => {
  const { client, clock, line, shows } = await newTab();
  const silent = await line(0);

  silent.tell(welcome(2));
  await settle();
  clock.pass(patience.answerMs);
  await settle();
  expect(silent.state, "the connection without entries").toBe("closed");
  clock.pass(patience.longestPauseMs);

  const slow = await line(1);

  slow.tell(welcome(2));
  await settle();
  slow.tell(entries(0, card));
  await settle();
  clock.pass(patience.answerMs);
  await settle();
  expect(slow.state, "the connection that got one entry").toBe("open");
  slow.tell(entries(1, bytesOf(entry("S2/s", "ann", [created("other")]))));
  await settle();
  clock.pass(patience.answerMs);
  await settle();
  clock.pass(patience.answerMs);
  await settle();
  expect(slow.state, "the connection that has everything").toBe("open");
  expect(client.picture().connection).toBe("live");
  expect(shows()).toEqual({ card: { x: 0 }, other: {} });
});

const partOf = (position: number, whole: Uint8Array, from: number, to = from + 40) => ({
  case: "part" as const,
  value: { position, offset: from, size: whole.length, bytes: whole.slice(from, to) },
});

test("a large entry loads when its last part is there, and each part is progress", async () => {
  const { client, clock, line, shows } = await newTab();
  const slow = await line(0);

  slow.tell(welcome(1));

  for (let from = 0; from + 10 < card.length; from += 10) {
    slow.tell(partOf(1, card, from, from + 10));
    await settle();
    clock.pass(patience.answerMs - 1);
    await settle();
    expect(shows(), "before the last part").toEqual({});
  }

  expect(slow.state, "a connection that gets parts").toBe("open");
  slow.tell(partOf(1, card, Math.floor((card.length - 1) / 10) * 10));
  await settle();
  expect(shows()).toEqual({ card: { x: 0 } });
  expect(client.picture().connection).toBe("live");
});

test("a connection that stops in the middle of an entry is left, and the entry begins again", async () => {
  const { clock, line, shows } = await newTab();
  const silent = await line(0);

  silent.tell(welcome(1));
  silent.tell(partOf(1, card, 0));
  await settle();
  clock.pass(patience.answerMs);
  await settle();
  clock.pass(patience.answerMs);
  await settle();
  expect(silent.state).toBe("closed");
  clock.pass(patience.longestPauseMs);

  const again = await line(1);

  again.tell(welcome(1));
  again.tell(partOf(1, card, 0));
  again.tell(partOf(1, card, 40, card.length));
  await settle();
  expect(shows()).toEqual({ card: { x: 0 } });
});

test.each<[string, (whole: Uint8Array) => ReturnType<typeof partOf>]>([
  ["leaves something out", (whole) => partOf(1, whole, 41)],
  ["comes twice", (whole) => partOf(1, whole, 0)],
  ["belongs to another entry", (whole) => partOf(2, whole, 40)],
  ["has another size", (whole) => partOf(1, whole.slice(1), 40)],
])("a part that %s ends the connection", async (_, next) => {
  const { line, shows } = await newTab();
  const wrong = await line(0);

  wrong.tell(welcome(2));
  wrong.tell(partOf(1, card, 0));
  wrong.tell(next(card));
  await sees(() => wrong.state, "closed");
  expect(shows()).toEqual({});
});

test("a mark goes back when everything before it is loaded, and not before", async () => {
  const { client, device, line } = await newTab();
  const server = await line(0);
  const written = Promise.withResolvers<void>();
  const bytes = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);

  device.slow = written.promise;
  server.tell(welcome(1));
  server.tell(entries(0, card));
  server.tell({ case: "mark", value: { bytes } });
  await settle();
  expect(wordsOf(server), "while the page still works").toEqual(["hello"]);
  written.resolve();
  await sees(() => wordsOf(server), ["hello", "mark"]);
  expect(server.said.at(-1)?.kind).toEqual({ case: "mark", value: { bytes } });
  expect(client.picture().objects.size).toBe(1);
});

test("a lost connection sends the same edits again, and names the oldest open one", async () => {
  const { client, clock, server, line, page } = await liveTab();

  await client.add(work([set("card", "x", 64)]));
  await client.add(work([set("card", "x", 128)]));
  server.tell(refused(1, "unavailable"));
  await settle();
  server.cut();
  expect(client.picture().connection).toBe("offline");
  await client.add(work([set("card", "y", 1)]));
  expect(edit(client, 3)).toEqual({ state: "open" });
  clock.pass(patience.longestPauseMs);

  const again = await line(1);

  expect(again.said).toEqual([
    {
      oldestOpenEdit: 2,
      kind: {
        case: "hello",
        value: {
          protocol: 6,
          clientId: "A",
          historyId: "history",
          position: 1,
          pass: "",
          page,
        },
      },
    },
  ]);
  again.tell(welcome(1));
  await settle();
  expect(wordsOf(again)).toEqual(["hello", "edit 2", "edit 3", "question"]);

  const second = server.said.filter(({ kind }) => kind.case === "edit")[1];

  expect(again.said[1]?.kind).toEqual(second?.kind);
  expect(again.said[2]).toMatchObject({ oldestOpenEdit: 2, kind: { value: { number: 3 } } });
  server.tell(refused(2, "unavailable"));
  server.cut();
  await settle();
  expect(edit(client, 2)).toEqual({ state: "sent" });
  expect(client.picture().connection).toBe("live");
});

test("a server that does not answer is left, and the edit is never called refused", async () => {
  const { client, clock, server, line } = await liveTab();

  await client.add(work([set("card", "x", 64)]));
  clock.pass(patience.answerMs - 1);
  await settle();
  expect(server.state).toBe("open");
  clock.pass(1);
  await settle();
  expect([server.state, client.picture().connection]).toEqual(["closed", "offline"]);
  expect(edit(client, 1)).toEqual({ state: "sent" });
  clock.pass(patience.longestPauseMs);

  const silent = await line(1);

  clock.pass(patience.answerMs);
  await settle();
  expect(silent.state).toBe("closed");
});

test("a page that opens again goes on with the edits that the device kept", async () => {
  const first = await liveTab();

  await first.client.add(work([set("card", "x", 64)]));
  await first.client.close();

  const { client, line, shows } = await newTab(newDevice(first.device.kept));
  const server = await line(0);

  expect(server.said[0]).toMatchObject({ oldestOpenEdit: 1, kind: { value: { clientId: "A" } } });
  server.tell(welcome(1));
  server.tell(entries(0, card));
  await settle();
  expect(shows()).toEqual({ card: { x: 64 } });
  expect(server.said[1]?.kind).toEqual(first.server.said[1]?.kind);
  expect(await client.add(work([set("card", "x", 128)]))).toBe(keyFor("A/2"));
});

test("under a new client id the open edits get new numbers and stay the same edits", async () => {
  const { client, clock, device, server, line, shows } = await liveTab();

  await client.add(work([set("card", "y", 1)]));
  await client.add(work([set("card", "x", 64)]));
  server.tell(refused(1, "unavailable"));
  await settle();
  server.cut();
  await client.add(work([set("card", "x", 128)]));
  clock.pass(patience.longestPauseMs);

  const again = await line(1);
  const before = device.kept?.edits.map(({ edit: own }) => own) ?? [];

  again.tell(welcome(1, "Z"));
  await settle();
  expect(before.map(({ number }) => number)).toEqual([2, 3]);
  expect(sentOn(again)).toEqual(
    before.map((own, index) => ({ ...own, clientId: "Z", number: index + 1 })),
  );
  expect(device.kept).toMatchObject({ clientId: "Z", nextNumber: 3 });
  expect(shows()).toEqual({ card: { x: 128 } });
  expect(await client.add(work([create("new")]))).toBe(keyFor("Z/3"));
});

test("a page sends nothing under a new client id before its device has it", async () => {
  const { client, clock, device, server, line } = await liveTab();

  await client.add(work([set("card", "x", 64)]));
  server.cut();
  clock.pass(patience.longestPauseMs);

  const again = await line(1);

  device.isFull = true;
  again.tell(welcome(1, "Z"));
  await settle();
  expect(wordsOf(again)).toEqual(["hello"]);
  expect(edit(client, 1)).toEqual({ state: "sent" });
  device.isFull = false;
  clock.pass(patience.fullMs);
  await settle();
  expect(wordsOf(again)).toEqual(["hello", "edit 1"]);
});

test("after a restore the page says nothing of an open edit before the server has looked", async () => {
  const { client, clock, server, line, shows } = await liveTab();
  const age = { isFromBefore: true };

  await client.add(work([set("card", "x", 64)]));
  await client.add(work([set("card", "x", 65)]));
  server.cut();
  await client.add(work([set("card", "x", 128)]));
  clock.pass(patience.longestPauseMs);

  const again = await line(1);

  again.tell(welcome(1, "A", "restored"));
  await settle();
  expect(wordsOf(again)).toEqual(["hello", "question", "question", "question"]);
  expect([1, 2, 3].map((number) => edit(client, number)?.state)).toEqual(["sent", "sent", "sent"]);
  again.tell(entries(0, card));
  tellFound(again, notInLog, cannotTell, { case: "saved", value: { position: 1 } });
  await settle();
  expect([1, 2, 3].map((number) => edit(client, number))).toEqual([
    { state: "refused", reason: "not saved", ...age },
    { state: "unknown", ...age },
    { state: "saved", position: 1 },
  ]);
  expect(shows()).toEqual({ card: { x: 0 } });
});

test("a page asks on each connection, and an edit that is sent again keeps its id", async () => {
  const { client, clock, device, server, line } = await liveTab();
  const changes = [set("card", "x", 64)];

  await client.add(work(changes));
  server.tell(refused(1, "unavailable"));
  await settle();

  const [first] = sentOn(server);

  for (const index of [1, 2]) {
    (await line(index - 1)).cut();
    clock.pass(patience.longestPauseMs);

    const again = await line(index);

    again.tell(welcome(1));
    await settle();
    expect(wordsOf(again), `connection ${index}`).toEqual(["hello", "question"]);
    tellFound(again, notInLog);
    await settle();
    expect(edit(client, 1)).toEqual({ state: "refused", reason: RefusalReason.unavailable });
  }

  expect(await client.add(work(changes), keyFor("A/1"))).toBe(keyFor("A/1"));

  const last = await line(2);

  expect(sentOn(last)).toEqual([{ ...first, number: 2 }]);
  tellFound(last, { case: "saved", value: { position: 1 } });
  await settle();
  expect(edit(client, 1), "a late answer to the question").toEqual({ state: "sent" });
  last.tell(answer(1, { case: "forgotten", value: { upTo: 1 } }));
  await settle();
  expect(edit(client, 1), "a late answer to the first number").toEqual({ state: "sent" });
  last.tell(answer(2, { case: "forgotten", value: { upTo: 1 } }));
  await settle();
  expect(edit(client, 1)).toEqual({ state: "refused", reason: "not saved" });
  expect(device.kept?.unseen).toMatchObject([{ how: { reason: "not saved" } }]);
});

test("only after nobody can tell, an edit that is sent again is a new one", async () => {
  const { client, server } = await liveTab();
  const changes = [set("card", "x", 64)];

  await client.add(work(changes));
  server.tell(answer(1, cannotTell));
  await settle();
  expect(edit(client, 1)).toEqual({ state: "unknown" });
  expect(await client.add(work(changes), keyFor("A/1"))).toBe(keyFor("A/2"));
});

test("a page asks about at most 16 edits at a time, and new edits go out beside them", async () => {
  const { client, clock, server, line } = await liveTab();

  for (let number = 1; number <= 20; number += 1) {
    await client.add(work([set("card", "x", number)]));
    server.tell(refused(number, "unavailable"));
  }

  await settle();
  server.cut();
  clock.pass(patience.longestPauseMs);

  const again = await line(1);
  const count = () => wordsOf(again).filter((word) => word === "question").length;

  again.tell(welcome(1));
  await settle();
  expect(count()).toBe(16);
  await client.add(work([set("card", "y", 1)]));
  expect(wordsOf(again).at(-1)).toBe("edit 21");
  tellFound(again, ...Array.from({ length: 16 }, () => notInLog));
  await settle();
  expect(count()).toBe(20);
});

test("edits that waited for a place go out as soon as questions are answered", async () => {
  const { client, clock, server, line } = await liveTab();

  for (let number = 1; number <= 16; number += 1) {
    await client.add(work([set("card", "x", number)]));
    server.tell(refused(number, "unavailable"));
  }

  await settle();
  server.cut();
  clock.pass(patience.longestPauseMs);

  const again = await line(1);

  again.tell(welcome(1));
  await settle();

  for (let number = 17; number <= 76; number += 1) {
    await client.add(work([set("card", "x", number)]));
  }

  await settle();
  expect(sentOn(again), "beside 16 questions").toHaveLength(48);
  tellFound(again, ...Array.from({ length: 16 }, () => notInLog));
  await settle();
  expect(sentOn(again)).toHaveLength(60);
});

test("an edit stays on the list when the device does not take what the server found", async () => {
  const { client, clock, device, server, line } = await liveTab();
  const age = { isFromBefore: true };

  await client.add(work([set("card", "x", 64)]));
  server.cut();
  clock.pass(patience.longestPauseMs);

  const again = await line(1);

  again.tell(welcome(1, "A", "restored"));
  again.tell(entries(0, card));
  await settle();
  device.isFull = true;
  tellFound(again, notInLog);
  await settle();
  expect(edit(client, 1), "while the device is full").toBeDefined();
  device.isFull = false;
  clock.pass(patience.fullMs);
  await settle();
  expect(edit(client, 1)).toEqual({ state: "refused", reason: "not saved", ...age });
});

const second = bytesOf(entry("S2/s", "ann", [created("second")]));
const third = bytesOf(entry("S3/s", "ann", [created("third")]));

test("a compressed message counts like any other, and the next one waits for it", async () => {
  const { client, server, shows } = await liveTab();

  server.tell(compressed(entries(1, second)));
  server.tell(entries(2, third));
  await client.add(work([set("card", "x", 64)]));
  expect(shows()).toEqual({ card: { x: 64 }, second: {}, third: {} });
  expect(server.state).toBe("open");
});

test("a message changes nothing when its connection drops while it is unpacked", async () => {
  const { client, server, shows } = await liveTab();

  server.tell(compressed(entries(1, second)));
  await Promise.resolve();
  await Promise.resolve();
  server.cut();
  await client.add(work([set("card", "x", 64)]));
  expect(shows()).toEqual({ card: { x: 64 } });
});

test("a compressed message that is broken closes the connection", async () => {
  const { client, problems, server, shows } = await liveTab();

  server.tell({ case: "compressed", value: { size: 9, deflate: new Uint8Array([255, 255]) } });
  await client.add(work([set("card", "x", 64)]));
  expect(server.state).toBe("closed");
  expect(problems.join()).toContain("bad_deflate");
  expect(shows()).toEqual({ card: { x: 64 } });
});

test("a message that is too large closes the connection", async () => {
  const { client, problems, server, shows } = await liveTab();

  server.tellBytes(new Uint8Array(maxBytes.serverMessage + 1));
  await client.add(work([set("card", "x", 64)]));
  expect(server.state).toBe("closed");
  expect(problems.join()).toContain("message_too_large");
  expect(shows()).toEqual({ card: { x: 64 } });
});

test("a gap or a message that makes no sense starts again from the first entry", async () => {
  const { client, clock, server, line, problems, shows } = await liveTab();

  await client.add(work([set("card", "y", 1)]));
  server.tell(entries(5, card));
  await settle();
  expect(problems).toEqual([
    "the tab starts again from the first entry: the next entries follow 5, and this tab has 1",
  ]);
  expect(edit(client, 1)).toEqual({ state: "sent" });
  clock.pass(patience.longestPauseMs);

  const again = await line(1);

  expect(again.said[0]).toMatchObject({ kind: { value: { historyId: "", position: 0 } } });
  again.tell(welcome(1));
  again.tell(entries(0, card));
  await settle();
  expect(shows()).toEqual({ card: { x: 0, y: 1 } });
  again.tellBytes(new Uint8Array([255, 255]));
  await settle();
  expect(problems[1]).toContain("cannot be read");
});

test("an edit that traps the core is not taken, and the tab goes on with a new core", async () => {
  let isPoison = false;

  const { client, clock, problems, server, line, shows } = await liveTab(newDevice(), async () => {
    const core = await newCore();

    return {
      ...core,
      step: (input) => {
        if (isPoison) {
          throw new CoreTrapped("planted");
        }

        return core.step(input);
      },
    };
  });

  await client.add(work([set("card", "y", 1)]));
  isPoison = true;
  await expect(client.add(work([set("card", "x", 64)]))).rejects.toThrow("does not take the edit");
  isPoison = false;
  expect(problems).toEqual(["the tab starts again from the first entry: planted"]);
  expect(server.said).toHaveLength(2);
  expect(server.state, "the connection of the lost core").toBe("closed");
  clock.pass(patience.longestPauseMs);

  const again = await line(1);

  expect(again.said[0]).toMatchObject({ kind: { value: { historyId: "", position: 0 } } });
  again.tell(welcome(1));
  again.tell(entries(0, card));
  await settle();
  expect(shows()).toEqual({ card: { x: 0, y: 1 } });
  expect(await client.add(work([set("card", "x", 128)]))).toBe(keyFor("A/2"));
});

test("an edit that the device has keeps its number, also when the core stops right after", async () => {
  let isPoison = false;
  let isKept = false;
  const own = newDevice();

  const device: TestDevice = {
    ...own,
    keep: async (kept) => {
      await own.keep(kept);
      isPoison = kept.edits.length === 1 && !isKept;
      isKept ||= isPoison;
    },
  };

  const { client, clock, line, shows } = await liveTab(device, async () => {
    const core = await newCore();

    return {
      ...core,
      step: (input) => {
        if (isPoison) {
          throw new CoreTrapped("planted");
        }

        return core.step(input);
      },
    };
  });

  expect(await client.add(work([set("card", "x", 64)])).catch(String)).toBe(keyFor("/1"));
  isPoison = false;
  expect(edit(client, 1)).toEqual({ state: "open" });
  clock.pass(patience.longestPauseMs);

  const again = await line(1);

  again.tell(welcome(1));
  again.tell(entries(0, card));
  await settle();
  expect(shows()).toEqual({ card: { x: 64 } });
  expect(wordsOf(again)).toEqual(["hello", "edit 1"]);
});

test("an own saved card stays when the connection drops while the tab loads again", async () => {
  const { client, clock, server, line, shows } = await liveTab();

  await client.add(work([create("mine")]));
  server.tell(entries(7, card));
  await settle();
  clock.pass(patience.longestPauseMs);

  const again = await line(1);

  const mine = bytesOf(
    withEdit(entry("A1/x", "ann", [created("mine")]), { digest: digestIn(server) }),
  );

  again.tell(welcome(3));
  again.tell(entries(0, card));
  again.tell(entries(1, mine));
  await settle();
  again.cut();
  await settle();
  expect(edit(client, 1)).toEqual({ state: "saved", position: 2 });
  expect(shows()).toEqual({ card: { x: 0 }, mine: {} });
});

test("an own saved card stays when the device cannot note the end beside it", async () => {
  const { client, clock, device, server, line, shows } = await liveTab();

  await client.add(work([create("mine")]));
  await client.add(work([set("card", "y", 1)]));
  server.tell(entries(7, card));
  await settle();
  clock.pass(patience.longestPauseMs);

  const second = await line(1);

  const mine = bytesOf(
    withEdit(entry("A1/x", "ann", [created("mine")]), { digest: digestIn(server) }),
  );

  const byOther = bytesOf(entry("B2/y", "bob", [fieldSet("card", "x", 9, 0, "ann")]));

  second.tell(welcome(4));
  await settle();
  device.isFull = true;
  second.tell(entries(0, card, mine, byOther));
  second.tell(entries(9, card));
  await settle();
  expect(second.state).toBe("closed");
  device.isFull = false;
  clock.pass(patience.longestPauseMs);

  const third = await line(2);

  third.tell(welcome(3));
  third.tell(entries(0, card));
  await settle();
  expect(shows(), "before its entry loads again").toEqual({ card: { x: 9, y: 1 }, mine: {} });
  third.tell(entries(1, mine, byOther));
  await settle();
  expect(shows()).toEqual({ card: { x: 9, y: 1 }, mine: {} });
  expect(edit(client, 1)).toEqual({ state: "saved", position: 2 });
  expect(edit(client, 2)).toEqual({ state: "sent" });
});

const mineIn = (server: Line, x: number): Uint8Array =>
  bytesOf(
    withEdit(entry("A1/x", "ann", [fieldSet("card", "x", x, 0, "ann")]), {
      digest: digestIn(server),
    }),
  );

test("a full device does not hold back what the server saved", async () => {
  const { client, clock, device, line, server, shows } = await liveTab();
  const state = () => `${server.state} and ${client.picture().connection}`;

  await client.add(work([set("card", "x", 64)]));

  const mine = mineIn(server, 64);

  device.isFull = true;
  server.tell(answer(1, { case: "saved", value: { position: 2 } }));
  await settle();
  expect(state(), "after the answer").toBe("open and live");
  expect(edit(client, 1)).toEqual({ state: "saved" });
  server.tell(entries(1, mine));
  await settle();
  expect(state(), "after the entry").toBe("open and live");
  expect(edit(client, 1)).toEqual({ state: "saved", position: 2 });
  expect(shows()).toEqual({ card: { x: 64 } });

  const old = device.kept;

  server.cut();
  clock.pass(patience.longestPauseMs);

  const again = await line(1);

  expect(again.said[0]?.oldestOpenEdit, "the device may ask about this one again").toBe(1);
  again.tell(welcome(2));
  await settle();
  expect(`${again.state} and ${client.picture().connection}`, "after the welcome").toBe(
    "open and live",
  );
  device.isFull = false;
  await client.add(work([set("card", "x", 128)]));
  expect(again.said.at(-1), "the first message after a good write").toMatchObject({
    oldestOpenEdit: 2,
    kind: { value: { number: 2 } },
  });
  await client.close();

  const reloaded = await newTab(newDevice(old));
  const last = await reloaded.line(0);

  last.tell(welcome(2));
  last.tell(entries(0, card, mine));
  await settle();
  expect(wordsOf(last), "a reload with the old record").toEqual(["hello", "edit 1"]);
  expect(edit(reloaded.client, 1)).toEqual({ state: "saved", position: 2 });
});

test("a page that only watches writes nothing for what others do", async () => {
  const { client, device, server, shows } = await liveTab();

  await settle();

  const before = device.asked;

  for (let position = 1; position <= 100; position += 1) {
    server.tell(
      entries(
        position,
        bytesOf(entry(`S${position + 1}/s`, "ann", [created(`card ${position}`, { x: position })])),
      ),
    );
  }

  await sees(() => shows()["card 100"], { x: 100 });
  expect(device.asked - before).toBe(0);

  await client.add(work([set("card", "x", 5)]));
  expect(device.kept?.edits, "its own edit").toMatchObject([{ edit: { number: 1 } }]);
});

test("a page that only watches shows what others do while its device does not answer", async () => {
  const { device, server, shows } = await liveTab();

  await settle();
  device.slow = new Promise(() => {});
  server.tell(entries(1, bytesOf(entry("S2/s", "ann", [created("other", { x: 5 })]))));
  await sees(() => shows()["other"], { x: 5 });
});

test("after a write that failed, the next one goes out, also when nothing changed since", async () => {
  const { client, device, server } = await liveTab();

  const hears = async (position: number) => {
    const before = device.asked;

    server.tell(
      entries(
        position,
        bytesOf(entry(`S${position + 1}/s`, "ann", [created(`card ${position}`, { x: 1 })])),
      ),
    );
    await settle();

    return device.asked - before;
  };

  await client.add(work([set("card", "x", 5)]));
  server.tell(refused(1, "unavailable"));
  await settle();
  device.isFull = true;
  await expect(client.seen(keyFor("A/1"))).rejects.toThrow("did not take the change");
  expect(await hears(1), "after a change that did not fit and went back").toBe(1);
  expect(await hears(2), "after a write without a change").toBe(1);
  device.isFull = false;
  expect(await hears(3), "the first that can succeed").toBe(1);
  expect(await hears(4), "after it").toBe(0);
});

test("a page writes its record once after it opened, also when it read the same", async () => {
  const kept = {
    ...{ person: "ann", clientId: "A", historyId: "history", nextNumber: 1 },
    ...{ edits: [], unseen: [] },
  };

  const { device } = await liveTab(newDevice(kept));

  await settle();
  expect(device.asked).toBe(1);
});

test("a saved edit that was dismissed stays away while the device is full", async () => {
  const { client, clock, device, server } = await liveTab();
  const keys = () => client.picture().list.map(({ key, state }) => `${labelOf(key)} ${state}`);

  await client.add(work([set("card", "x", 64)]));
  await client.add(work([set("card", "y", 64)]));

  const mine = mineIn(server, 64);

  device.isFull = true;
  server.tell(answer(1, { case: "saved", value: { position: 2 } }));
  server.tell(entries(1, mine));
  server.tell(refused(2, "changed"));
  await sees(() => keys(), ["A/1 saved", "A/2 waiting"]);
  await client.seen(keyFor("A/1"));
  expect(keys(), "at once").toEqual(["A/2 waiting"]);
  clock.pass(patience.fullMs);
  await settle();
  server.tell(entries(2, bytesOf(entry("B1/b", "bob", [created("other")]))));
  await sees(() => client.picture().objects.has("other"), true);
  expect(keys(), "after the next refused note").toEqual(["A/2 waiting"]);
  device.isFull = false;
  clock.pass(patience.fullMs);
  await sees(() => keys(), ["A/2 refused"]);
  expect(device.kept?.edits).toEqual([]);
});

test("a tab with a full device shows the canvas, and takes no edit", async () => {
  const device = newDevice();

  device.isFull = true;

  const { client, line, server, shows } = await liveTab(device);

  expect(client.picture().connection).toBe("live");
  await expect(client.add(work([set("card", "x", 64)]))).rejects.toThrow("the device did not keep");
  expect(wordsOf(server)).toEqual(["hello"]);
  expect(server.state).toBe("open");
  device.isFull = false;
  await client.add(work([set("card", "x", 64)]));
  expect(shows()).toEqual({ card: { x: 64 } });
  expect(wordsOf(await line(0))).toEqual(["hello", "edit 2"]);
  expect(device.kept).toMatchObject({ clientId: "A", edits: [{ state: "sent" }] });
});

test("a tab names no number as done that its device would give out again", async () => {
  const { client, clock, device, line, server } = await liveTab();

  device.isFull = true;
  await expect(client.add(work([set("card", "x", 64)]))).rejects.toThrow("the device did not keep");
  await expect(client.add(work([set("card", "x", 65)]))).rejects.toThrow("the device did not keep");
  server.cut();
  clock.pass(patience.longestPauseMs);

  const again = await line(1);

  expect(again.said[0]?.oldestOpenEdit).toBe(1);
  expect(device.kept).toMatchObject({ nextNumber: 1, edits: [] });
});

test("a tab with a core of another version does not open, and connects to nobody", async () => {
  const lines: Array<string> = [];

  const opening = openClient(
    {
      ...{
        openCore: async () => ({ ...(await newCore()), version: "0.0.1" }),
        device: newDevice(),
      },
      ...{ clock: newClock(), random: Math.random, report: () => {} },
      newName: () => new Uint8Array(16),
      digest: async () => new Uint8Array(32),
      connect: () => {
        lines.push("a connection");

        return { send: () => {}, close: () => {} };
      },
    },
    () => {},
  );

  await expect(opening).rejects.toThrow(
    "Install the same version of all @sanguine.build packages.",
  );
  expect(lines).toEqual([]);
});

test("a tab that cannot open a new core or a connection tries again", async () => {
  let isFull = false;
  let tries = 0;

  const { client, clock, line, lines, network, server, shows } = await liveTab(
    newDevice(),
    async () => {
      tries += 1;

      if (isFull) {
        throw new Error("no memory for a core");
      }

      return newCore();
    },
  );

  isFull = true;
  server.tell(entries(7, card));
  await settle();
  expect(server.state, "the connection of the lost copy").toBe("closed");
  tries = 0;
  clock.pass(patience.longestPauseMs);
  await settle();
  isFull = false;
  network.isBroken = true;
  clock.pass(patience.longestPauseMs);
  await settle();
  expect(tries, "the times that the tab tried to open a core").toBe(2);
  expect(client.picture().connection).toBe("offline");
  network.isBroken = false;
  clock.pass(patience.longestPauseMs);
  await settle();
  expect(lines.length, "the connections of the tab").toBe(2);

  const again = await line(1);

  again.tell(welcome(1));
  again.tell(entries(0, card));
  await settle();
  expect(client.picture().connection).toBe("live");
  expect(shows()).toEqual({ card: { x: 0 } });
});

test("a closed tab stops trying to open a core", async () => {
  let isFull = false;
  let tries = 0;

  const { client, server } = await liveTab(newDevice(), async () => {
    tries += 1;

    if (isFull && tries < 100) {
      throw new Error("no memory for a core");
    }

    return newCore();
  });

  isFull = true;
  tries = 0;
  server.tell(entries(7, card));
  await settle();
  await client.close();
  await settle();
  expect(tries, "the tries after it closed").toBe(0);
});

test("an edit that does not fit beside the open ones is not taken, and nothing else changes", async () => {
  const { client, server } = await liveTab();
  const changes = Array.from({ length: 4000 }, (_, index) => set("card", "x", index));

  for (let edit = 1; edit <= 24; edit += 1) {
    await client.add(work(changes));
  }

  await expect(client.add(work(changes))).rejects.toThrow("does not take the edit");
  expect(openEdits(client)).toHaveLength(24);
  expect(server.state).toBe("open");
  expect(await client.add(work([set("card", "x", 1)]))).toBe(keyFor("A/25"));
}, 30_000);

test("an edit that the device cannot keep is not taken", async () => {
  const { client, device, server, shows } = await liveTab();

  device.isFull = true;
  await expect(client.add(work([set("card", "x", 64)]))).rejects.toThrow("the device did not keep");
  expect(shows()).toEqual({ card: { x: 0 } });
  expect(server.said).toHaveLength(1);
  device.isFull = false;
  await client.add(work([set("card", "x", 128)]));
  expect(shows()).toEqual({ card: { x: 128 } });
});

test("an edit that takes the place of another one is one write, or no write", async () => {
  const first = await liveTab();
  const changes = [set("card", "x", 64)];

  await first.client.add(work(changes));
  first.server.tell(refused(1, "unavailable"));
  await settle();
  await first.client.close();

  const { client, device, line } = await newTab(newDevice(first.device.kept));
  const server = await line(0);

  server.tell(welcome(1));
  server.tell(entries(0, card));
  await settle();
  device.isFull = true;
  await expect(client.add(work(changes), keyFor("A/1"))).rejects.toThrow("the device did not keep");
  expect(device.kept).toMatchObject({ edits: [], unseen: [{ edit: { number: 1 } }] });
  expect(client.picture().list).toMatchObject([{ key: keyFor("A/1"), reason: "not kept" }]);
  device.isFull = false;

  const kept = Promise.withResolvers<void>();

  device.slow = kept.promise;
  device.events.length = 0;

  const change = client.add(work(changes), keyFor("A/1"));

  await settle();
  expect(client.picture().list, "while the device writes").toMatchObject([
    { state: "waiting", step: "keeping" },
  ]);
  kept.resolve();
  await change;
  expect(device.events).toEqual([
    "kept 3 open and nothing unseen",
    "kept 3 sent and nothing unseen",
    "sent 3",
  ]);
  expect(client.picture().list).toMatchObject([
    { key: keyFor("A/1"), state: "waiting", step: "sent" },
  ]);
});

test("a tab says that it is stuck when no new core opens, and goes on when one does", async () => {
  let isFull = false;

  const { client, clock, line, server, shows } = await liveTab(newDevice(), async () => {
    if (isFull) {
      throw new Error("no memory for a core");
    }

    return newCore();
  });

  const says = () => (client.picture().isStuck ? "is stuck" : "goes on");

  isFull = true;
  server.tell(entries(7, card));
  await settle();

  for (let round = 1; round <= patience.coreTries; round += 1) {
    expect(says(), `after ${round - 1} tries`).toBe("goes on");
    clock.pass(patience.longestPauseMs);
    await settle();
  }

  expect(says()).toBe("is stuck");
  expect(shows(), "the old picture").toEqual({ card: { x: 0 } });
  isFull = false;
  clock.pass(patience.longestPauseMs);
  await line(1);
  expect(says()).toBe("goes on");
});

test("two tabs that lose one server do not come back at the same moment", async () => {
  const [early, late] = await Promise.all([
    newTab(newDevice(), newCore, () => 0.1),
    newTab(newDevice(), newCore, () => 0.9),
  ]);

  const calls = () => [early.lines.length, late.lines.length];

  for (const tab of [early, late]) {
    const line = await tab.line(0);

    line.cut();
  }

  for (const tab of [early, late]) {
    tab.clock.pass(patience.longestPauseMs / 2);
  }

  await settle();
  expect(calls(), "after half of the longest pause").toEqual([2, 1]);

  for (const tab of [early, late]) {
    tab.clock.pass(patience.longestPauseMs / 2);
  }

  await settle();
  expect(calls(), "after the longest pause").toEqual([2, 2]);
});
