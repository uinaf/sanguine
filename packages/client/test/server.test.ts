import { deflateRawSync } from "node:zlib";

import {
  encodeServerMessage,
  LaterReason,
  RefusalReason,
  type ServerMessageKind,
} from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import {
  bytesOf,
  create,
  created,
  entry,
  fieldSet,
  type NamedChange,
  set,
  withEdit,
} from "../../core/test/words.ts";
import { settle } from "../../room/test/harness.ts";
import { patience } from "../src/budget.ts";
import {
  answer,
  card,
  edit,
  entries,
  type Line,
  liveTab,
  type LiveTab,
  newDevice,
  newTab,
  pauseOf,
  reconnected,
  refused,
  sees,
  taken,
  welcome,
  wordsOf,
  work,
  tellFound,
  cannotTell,
} from "./harness.ts";

const saved = (number: number, position: number): ServerMessageKind =>
  answer(number, { case: "saved", value: { position } });

function digestOf({ said }: Line, number: number): Uint8Array {
  const digest = said
    .flatMap(({ kind }) => (kind.case === "edit" ? [kind.value] : []))
    .find((sent) => sent.number === number)?.digest;

  if (digest === undefined) {
    throw new Error(`the client did not send edit ${number}`);
  }

  return digest;
}

const ownEntry = (line: Line, number: number, change: NamedChange): Uint8Array =>
  bytesOf(withEdit(entry(`A${number}/x`, "ann", [change]), { digest: digestOf(line, number) }));

const statesOf = ({ client }: LiveTab): Array<string> =>
  [1, 2, 3].map((number) => edit(client, number)?.state ?? "gone");

const sightOf = ({ client, shows }: LiveTab): string =>
  `${client.picture().connection} with ${Object.keys(shows()).join(" and ")}`;

const second = bytesOf(entry("S2/s", "ann", [created("second")]));

async function loadingAgain(tab: LiveTab): Promise<Line> {
  tab.server.tell(entries(7, card));
  await taken(tab);
  expect(tab.server.state).toBe("closed");

  return reconnected(tab);
}

async function leavesAtTheLimit(tab: LiveTab, line: Line): Promise<void> {
  tab.clock.pass(patience.answerMs - 1);
  await taken(tab);
  expect(line.state, "just before the limit").toBe("open");
  tab.clock.pass(1);
  await sees(() => line.state, "closed", "at the limit");
}

async function loadsAll(tab: LiveTab, clientId?: string): Promise<void> {
  const again = await reconnected(tab);

  again.tell(welcome(2, clientId));
  again.tell(entries(0, card, second));
  await taken(tab);
  expect(sightOf(tab)).toBe("live with card and second");
}

test("the entry of another edit is not an own one, also when only the last byte differs", async () => {
  const tab = await liveTab();

  await tab.client.add(work([set("card", "x", 64)]));

  const own = digestOf(tab.server, 1);
  const byOther = entry("A1/x", "ann", [fieldSet("card", "x", 9, 0, "ann")]);

  tab.server.tell(
    entries(1, bytesOf(withEdit(byOther, { digest: own.with(31, (own.at(31) ?? 0) ^ 1) }))),
  );
  await taken(tab);
  expect(statesOf(tab)[0]).toBe("sent");
  expect(tab.shows()).toEqual({ card: { x: 64 } });
});

test("an answer is about one edit of one client", async () => {
  const tab = await liveTab();
  const { client, server } = tab;

  await client.add(work([set("card", "x", 64)]));
  await client.add(work([set("card", "x", 65)]));
  await client.add(work([set("card", "x", 66)]));
  server.tell(saved(2, 2));
  await taken(tab);
  expect(statesOf(tab), "after the answer to the second one").toEqual(["sent", "saved", "sent"]);
  server.tell({
    case: "answer",
    value: {
      ...{ clientId: "Z", editNumber: 3 },
      outcome: { case: "refused", value: { reason: RefusalReason.unavailable } },
    },
  });
  await taken(tab);
  expect(statesOf(tab), "after an answer to another client").toEqual(["sent", "saved", "sent"]);
});

test("an edit without an answer is not forgotten when the one after it has one", async () => {
  const tab = await liveTab();

  tab.server.cut();
  await tab.client.add(work([set("card", "x", 64)]));
  await tab.client.add(work([set("card", "y", 1)]));

  const again = await reconnected(tab);

  again.tell(welcome(1));
  again.tell(saved(2, 2));
  await taken(tab);
  expect(statesOf(tab)).toEqual(["sent", "saved", "gone"]);
  await leavesAtTheLimit(tab, again);

  const third = await reconnected(tab);

  third.tell(welcome(1));
  await taken(tab);
  expect(wordsOf(third)).toEqual(["hello", "edit 1"]);
  third.tell(saved(1, 3));
  await taken(tab);
  expect(statesOf(tab)).toEqual(["saved", "saved", "gone"]);
});

test("the time for an answer begins when the canvas has loaded", async () => {
  const tab = await liveTab();

  tab.server.cut();
  await tab.client.add(work([set("card", "x", 64)]));

  const again = await reconnected(tab);
  const third = bytesOf(entry("S3/s", "ann", [created("third")]));

  again.tell(welcome(3));
  await taken(tab);
  expect(wordsOf(again)).toEqual(["hello", "edit 1"]);
  tab.clock.pass(patience.answerMs - 1);
  again.tell(entries(1, second));
  await taken(tab);
  tab.clock.pass(patience.answerMs - 1);
  again.tell(entries(2, third));
  await taken(tab);
  await leavesAtTheLimit(tab, again);
  expect(statesOf(tab)[0]).toBe("sent");
});

test("the time for an answer begins when a tab has loaded again", async () => {
  const tab = await liveTab();

  await tab.client.add(work([set("card", "x", 64)]));

  const again = await loadingAgain(tab);

  again.tell(welcome(1));
  await taken(tab);
  tab.clock.pass(patience.answerMs - 1);
  again.tell(entries(0, card));
  await taken(tab);
  await leavesAtTheLimit(tab, again);
});

test("an edit of an older client is saved as soon as its entry loads", async () => {
  const tab = await liveTab();

  await tab.client.add(work([set("card", "x", 64)]));

  const own = ownEntry(tab.server, 1, fieldSet("card", "x", 64, 0, "ann"));
  const again = await reconnected(tab);

  again.tell(welcome(3, "B"));
  await taken(tab);
  expect(statesOf(tab)[0], "under the new client id").toBe("sent");
  again.tell(entries(1, own));
  await taken(tab);
  expect(statesOf(tab)[0], "before the last entry").toBe("saved");
});

const editsTo = (server: Line): Array<string> =>
  wordsOf(server).filter((word) => word.startsWith("edit"));

test("a ping follows an edit without an answer, and only one is under way", async () => {
  const tab = await liveTab();
  const { client, clock, server } = tab;

  const passes = async (ms: number): Promise<Array<string>> => {
    clock.pass(ms);
    await settle();

    return wordsOf(server).slice(1);
  };

  await client.add(work([set("card", "x", 64)]));
  expect(await passes(patience.pingMs - 1), "just before").toEqual(["edit 1"]);
  expect(await passes(1), "after 80 ms").toEqual(["edit 1", "ping"]);
  await client.add(work([set("card", "x", 65)]));

  const both = ["edit 1", "ping", "edit 2"];

  expect(await passes(patience.pingMs), "before the pong").toEqual(both);
  server.tell({ case: "pong", value: {} });
  expect(await passes(0), "after the pong").toEqual([...both, "ping"]);
  server.tell({ case: "pong", value: {} });
  expect(await passes(patience.pingMs), "when both had their ping").toEqual([...both, "ping"]);
});

test("a ping waits for the device, and then names the oldest open edit", async () => {
  const tab = await liveTab();
  const { client, clock, device, server } = tab;
  const written = Promise.withResolvers<void>();

  await client.add(work([set("card", "x", 64)]));
  await client.add(work([set("card", "x", 65)]));
  device.slow = written.promise;
  server.tell(saved(1, 2));
  clock.pass(patience.pingMs);
  await settle();
  expect(wordsOf(server), "while the device writes").toEqual(["hello", "edit 1", "edit 2"]);
  written.resolve();
  await sees(() => wordsOf(server).slice(3), ["ping"], "after the write");
  expect(server.said.at(-1)?.oldestOpenEdit).toBe(2);
});

test("a page that only looks notices a dead connection, and is live again on the next one", async () => {
  const tab = await liveTab();
  const { client, clock, lines, server } = tab;

  const passes = async (ms: number): Promise<string> => {
    clock.pass(ms);
    await settle();

    return `${client.picture().connection} after ${wordsOf(server).slice(1).join(" ")}`;
  };

  expect(await passes(patience.quietMs - 1), "just before").toBe("live after ");
  server.tell({ case: "later", value: { editNumber: 1, reason: LaterReason.tooFast } });
  expect(await passes(patience.quietMs - 1), "a message starts the time again").toBe("live after ");
  expect(await passes(1), "after 15 s").toBe("live after ping");
  server.tell({ case: "pong", value: {} });
  expect(await passes(patience.answerMs), "with a pong").toBe("live after ping");
  expect(await passes(patience.quietMs - patience.answerMs)).toBe("live after ping ping");
  expect(await passes(patience.answerMs - 1), "no word yet").toBe("live after ping ping");
  expect(await passes(1), "no word within 10 s").toBe("offline after ping ping");
  expect(server.state).toBe("closed");

  const again = await reconnected(tab);

  again.tell(welcome(1));
  await sees(() => client.picture().connection, "live");
  expect(lines).toHaveLength(2);
});

test("a page whose edit waits for space stays connected for 10 minutes, and sends it once", async () => {
  const { client, clock, lines, server } = await liveTab();

  await client.add(work([set("card", "x", 64)]));
  await sees(() => wordsOf(server), ["hello", "edit 1"]);

  for (let passed = 0; passed < 600_000; passed += 5000) {
    server.tell({ case: "later", value: { editNumber: 1, reason: LaterReason.storageFull } });
    await settle();
    clock.pass(5000);
    await settle();
    expect(client.picture(), `after ${passed} ms`).toMatchObject({
      connection: "live",
      whyLate: "storage_full",
    });
  }

  expect(lines).toHaveLength(1);
  expect(wordsOf(server).filter((word) => word.startsWith("edit"))).toEqual(["edit 1"]);
  server.tell(saved(1, 2));
  await sees(() => client.picture().whyLate, null);
});

test("a quiet page asks the host when the connection has one, and never the room", async () => {
  const tab = await liveTab();
  const { client, clock, network } = tab;

  network.hasHost = true;

  const server = await reconnected(tab);

  const passes = async (ms: number): Promise<string> => {
    clock.pass(ms);
    await settle();

    return `${client.picture().connection}, asked ${server.asked}`;
  };

  server.tell(welcome(1));
  await sees(() => client.picture().connection, "live");
  expect(await passes(patience.quietMs), "after 15 s").toBe("live, asked 1");
  server.answer();
  expect(await passes(patience.quietMs - 1), "an answer starts the time again").toBe(
    "live, asked 1",
  );
  expect(await passes(1)).toBe("live, asked 2");
  expect(await passes(patience.answerMs), "without an answer").toBe("offline, asked 2");
  expect(wordsOf(server), "what reached the room").toEqual(["hello"]);
});

test.each(["the room", "the host"])(
  "an edit without an answer ends the connection after 10 seconds, also when %s answers every ping",
  async (who) => {
    const tab = await liveTab();
    const { client, clock, network } = tab;

    network.hasHost = who === "the host";

    const server = await reconnected(tab);

    server.tell(welcome(1));
    await sees(() => client.picture().connection, "live");
    clock.pass(patience.quietMs - 1000);
    await settle();
    await client.add(work([set("card", "x", 64)]));

    const answers = async (ms: number): Promise<void> => {
      for (let left = ms; left > 0; left -= 500) {
        clock.pass(500);
        await settle();
        server.answer();
        server.tell({ case: "pong", value: {} });
        await settle();
      }
    };

    await answers(patience.answerMs - 500);
    expect(server.state, "just before").toBe("open");
    await answers(500);
    expect(server.state, "after 10 s").toBe("closed");
    expect(edit(client, 1), "the edit").toEqual({ state: "sent" });
  },
);

const byOthers = (count: number): Array<Uint8Array> =>
  Array.from({ length: count }, (_, at) =>
    bytesOf(entry(`S${at + 2}/s`, "bob", [created(`other ${at}`, { x: at })])),
  );

test.each([
  { who: "the next person who signs in", person: "bob", line: 2 },
  { who: "a page that the server knows no more", person: "ann", line: 1 },
])("$who does not wait for the trap of the client before", async ({ person, line }) => {
  const tab = await liveTab();

  await tab.client.add(work([set("card", "x", 64)]));
  tab.server.tell(refused(1, "trapped"));
  await sees(() => tab.client.picture().isPaused, true);

  const other = await reconnected(tab);

  other.tell(welcome(1, "B", "history", person));

  const own = await tab.line(line);

  if (own !== other) {
    own.tell(welcome(1, "B", "history", person));
  }

  await sees(() => tab.client.picture().isPaused, false);
  await tab.client.add(work([set("card", "x", 65)]));
  await sees(() => wordsOf(own).filter((word) => word.startsWith("edit")).length, 1);
});

test("a pong that comes late, behind a long download, does not end the connection", async () => {
  const { client, clock, lines, server } = await liveTab();

  clock.pass(patience.quietMs);
  await settle();
  expect(wordsOf(server), "after 15 s").toEqual(["hello", "ping"]);

  for (const [at, each] of byOthers(4).entries()) {
    clock.pass(patience.answerMs - 1);
    await settle();
    server.tell(entries(at + 1, each));
    await settle();
  }

  server.tell({ case: "pong", value: {} });
  await settle();
  expect([client.picture().connection, server.state, lines.length]).toEqual(["live", "open", 1]);
  expect(wordsOf(server), "asked while it loads").toEqual(["hello", "ping"]);
});

test("a page that reads a large canvas stays, also when the host leaves out every pong", async () => {
  const tab = await liveTab();
  const { client, clock, network } = tab;

  network.hasHost = true;

  const server = await reconnected(tab);
  const others = byOthers(8);

  const reads = async (from: number, to: number): Promise<void> => {
    for (const [at, each] of others.slice(from, to).entries()) {
      clock.pass(patience.answerMs - 1);
      await settle();
      expect(server.state, `before entry ${from + at + 2}`).toBe("open");
      server.tell(entries(from + at + 1, each));
      await settle();
    }
  };

  server.tell(welcome(5));
  await settle();
  await reads(0, 4);
  await sees(() => client.picture().connection, "live");
  expect(server.asked, "while it loads").toBe(0);
  clock.pass(patience.quietMs);
  await settle();
  expect(server.asked, "after 15 s").toBe(1);
  await reads(4, 8);
  expect([client.picture().connection, server.state, server.asked]).toEqual(["live", "open", 1]);
});

test("entries that are missing end the connection after 10 seconds, also when every ping is answered", async () => {
  const tab = await liveTab();
  const { clock, network } = tab;

  network.hasHost = true;

  const server = await reconnected(tab);

  server.tell(welcome(3));
  await settle();

  for (let left = patience.answerMs; left > 0; left -= 500) {
    expect(server.state, `${left} ms before`).toBe("open");
    clock.pass(500);
    await settle();
    server.answer();
    server.tell({ case: "pong", value: {} });
    await settle();
  }

  expect(server.state, "after 10 s").toBe("closed");
});

test("a server that sends all the time but never answers an edit loses the connection", async () => {
  const { client, clock, server } = await liveTab();

  await client.add(work([set("card", "x", 64)]));

  for (const [at, each] of byOthers(patience.answerMs / 1000).entries()) {
    expect(server.state, `after ${at} s`).toBe("open");
    clock.pass(1000);
    await settle();
    server.tell(entries(at + 1, each));
    await settle();
  }

  expect(server.state, "after 10 s").toBe("closed");
  expect(edit(client, 1)).toEqual({ state: "sent" });
});

test("a connection that does not take a ping is left", async () => {
  const tab = await liveTab();
  const { client, clock, server } = tab;

  await client.add(work([set("card", "x", 64)]));
  server.isBroken = true;
  clock.pass(patience.pingMs);
  await sees(() => server.state, "closed", "after 80 ms");
  expect(tab.problems).toEqual(["the tab cannot ask for an answer: the socket is broken"]);
});

test("no ping follows an edit that has its answer", async () => {
  const tab = await liveTab();
  const { client, clock, server } = tab;

  await client.add(work([set("card", "x", 64)]));
  server.tell(saved(1, 2));
  await taken(tab);
  clock.pass(patience.pingMs);
  await settle();
  expect(wordsOf(server)).toEqual(["hello", "edit 1"]);
});

test("a client whose edit trapped sends nothing for a minute, also after a reconnect", async () => {
  const tab = await liveTab();
  const { client, clock, server } = tab;

  await client.add(work([set("card", "x", 64)]));
  await client.add(work([set("card", "x", 65)]));
  expect(pauseOf(client), "before the trap").toBe("sends");
  server.tell(refused(1, "trapped"));
  await settle();
  expect(pauseOf(client), "after the trap").toBe("pauses");
  await client.add(work([set("card", "x", 66)]));
  expect(edit(client, 3), "an edit in the minute").toEqual({ state: "open" });
  clock.pass(patience.answerMs);
  await settle();
  expect(server.state, "after the time for an answer").toBe("open");
  expect(editsTo(server)).toEqual(["edit 1", "edit 2"]);

  const again = await reconnected(tab);

  again.tell(welcome(1));
  clock.pass(patience.trappedMs - patience.answerMs - patience.longestPauseMs - 1);
  await settle();
  again.tell({ case: "pong", value: {} });
  expect(editsTo(again), "just before the minute is over").toEqual([]);
  clock.pass(1);
  await settle();
  expect(editsTo(again), "after a minute").toEqual(["edit 2", "edit 3"]);
  expect(pauseOf(client), "after a minute").toBe("sends");
  expect(statesOf(tab)).toEqual(["refused", "sent", "sent"]);
});

test("a reload forgets the minute, and its edits are saved when the room answers again", async () => {
  const before = await liveTab();

  await before.client.add(work([set("card", "x", 64)]));
  await before.client.add(work([set("card", "x", 65)]));
  before.server.tell(refused(1, "trapped"));
  await settle();
  await before.client.add(work([set("card", "x", 66)]));
  await before.client.close();

  const tab = await newTab(newDevice(before.device.kept));
  const { client, clock, device, lines } = tab;
  const roundMs = patience.answerMs + patience.longestPauseMs;
  const states = () => [1, 2, 3].map((number) => edit(client, number)?.state);
  const onDevice = () => device.kept?.edits.map((each) => `${each.edit.number} ${each.state}`);

  const joins = async (index: number): Promise<Line> => {
    const line = await tab.line(index);

    line.tell(welcome(1));

    if (index === 0) {
      line.tell(entries(0, card));
    }

    await sees(
      () => wordsOf(line),
      ["hello", "edit 2", "edit 3", "question"],
      `connection ${index}`,
    );

    return line;
  };

  for (let round = 0; round * roundMs < patience.trappedMs; round += 1) {
    const silent = await joins(round);

    clock.pass(patience.answerMs);
    await sees(() => silent.state, "closed", `after 10 s without an answer, round ${round}`);
    expect(states(), `round ${round}`).toEqual(["refused", "sent", "sent"]);
    expect(onDevice(), `round ${round}`).toEqual(["2 sent", "3 sent"]);
    clock.pass(patience.longestPauseMs);
  }

  expect(lines.length, "connections in the minute").toBeLessThanOrEqual(6);

  const server = await joins(patience.trappedMs / roundMs);

  server.tell(saved(2, 2));
  server.tell(saved(3, 3));
  server.tell(
    entries(
      1,
      ownEntry(server, 2, fieldSet("card", "x", 65, 0, "ann")),
      ownEntry(server, 3, fieldSet("card", "x", 66, 65, "ann")),
    ),
  );
  await settle();
  expect(states(), "after the minute").toEqual(["refused", "saved", "saved"]);
  expect(onDevice()).toEqual([]);
  expect(tab.shows()).toEqual({ card: { x: 66 } });
});

test("what waited in the minute goes out once on the same connection, and what is saved does not", async () => {
  const { client, clock, server } = await liveTab();

  await client.add(work([set("card", "x", 64)]));
  await client.add(work([set("card", "x", 65)]));
  await client.add(work([set("card", "x", 66)]));
  server.tell(refused(1, "trapped"));
  server.tell(saved(2, 2));
  await settle();
  clock.pass(patience.trappedMs);
  await settle();
  expect(wordsOf(server).filter((word) => word !== "ping")).toEqual([
    ...["hello", "edit 1", "edit 2", "edit 3"],
    "edit 3",
  ]);
});

test("the page hears when the minute is over, and nothing after it is closed", async () => {
  const [tab, closed] = [await liveTab(), await liveTab()];

  for (const { client, server } of [tab, closed]) {
    await client.add(work([set("card", "x", 64)]));
    server.tell(refused(1, "trapped"));
    await settle();
  }

  let heard = 0;

  for (const { watchers } of [tab, closed]) {
    watchers.push(() => {
      heard += 1;
    });
  }

  await closed.client.close();
  await settle();
  expect(heard, "after the close").toBe(0);
  tab.clock.pass(patience.trappedMs);
  await settle();
  expect(pauseOf(tab.client)).toBe("sends");
  expect(heard, "after the minute").toBe(1);
});

test("a trap counts also when the device cannot keep its answer", async () => {
  const { client, device, server } = await liveTab();

  await client.add(work([set("card", "x", 64)]));
  device.isFull = true;
  server.tell(refused(1, "trapped"));
  await settle();
  expect(edit(client, 1), "an end that the device does not have").toEqual({ state: "sent" });
  expect(server.state).toBe("open");
  expect(pauseOf(client)).toBe("pauses");
});

test("a minute that ends behind a second trap does not end the second minute", async () => {
  const { client, clock, device, server } = await liveTab();
  const written = Promise.withResolvers<void>();

  await client.add(work([set("card", "x", 64)]));
  await client.add(work([set("card", "x", 65)]));
  server.tell(refused(1, "trapped"));
  await settle();
  device.slow = written.promise;

  const third = client.add(work([set("card", "x", 66)]));

  await settle();
  server.tell(refused(2, "trapped"));
  clock.pass(patience.trappedMs);
  await settle();
  written.resolve();
  await third;
  await settle();
  expect(pauseOf(client)).toBe("pauses");
  expect(wordsOf(server).filter((word) => word !== "ping")).toEqual(["hello", "edit 1", "edit 2"]);
});

test("a second trap begins the minute again", async () => {
  const tab = await liveTab();
  const { client, clock, server } = tab;

  await client.add(work([set("card", "x", 64)]));
  await client.add(work([set("card", "x", 65)]));
  server.tell(refused(1, "trapped"));
  await settle();
  clock.pass(patience.trappedMs - 1);
  server.tell(refused(2, "trapped"));
  await settle();
  clock.pass(1);
  await settle();
  expect(pauseOf(client), "a minute after the first one").toBe("pauses");
  clock.pass(patience.trappedMs - 1);
  await settle();
  expect(pauseOf(client), "a minute after the second one").toBe("sends");
});

test("a server that goes silent is left, also while the tab loads again", async () => {
  const tab = await liveTab();
  const again = await loadingAgain(tab);

  again.tell(welcome(1));
  await taken(tab);
  await leavesAtTheLimit(tab, again);
  await loadsAll(tab);
});

test("another history says nothing of what the old one saved, and is not left again", async () => {
  const tab = await liveTab();
  const { client, server } = tab;

  await client.add(work([set("card", "x", 64)]));
  await client.add(work([set("card", "y", 1)]));
  server.tell(entries(1, ownEntry(server, 1, fieldSet("card", "x", 64, 0, "ann"))));
  server.tell(saved(2, 3));
  await taken(tab);
  expect(statesOf(tab), "in the old history").toEqual(["saved", "saved", "gone"]);

  const restored = await reconnected(tab);

  restored.tell(welcome(1, "A", "restored"));
  restored.tell(entries(0, card));
  await taken(tab);
  expect(statesOf(tab), "in the restored one").toEqual(["gone", "sent", "gone"]);
  tellFound(restored, cannotTell);
  await client.add(work([set("card", "x", 65)]));

  const again = await reconnected(tab);

  again.tell(welcome(1, "A", "restored"));
  await taken(tab);
  expect(statesOf(tab), "after the next connection").toEqual(["gone", "unknown", "sent"]);
  expect(wordsOf(again)).toEqual(["hello", "edit 3"]);
});

test("a tab is not live with an entry that its core refuses", async () => {
  const tab = await liveTab();
  const wrong = entry("S2/s", "ann", [fieldSet("nowhere", "x", 9, 0, "ann")]);

  tab.server.tell(entries(1, bytesOf(wrong)));
  await taken(tab);
  expect(sightOf(tab)).toBe("offline with card");
  await loadsAll(tab);
});

const byOther = bytesOf(entry("B3/y", "bob", [created("other")]));

async function withOlderPicture(
  tab: LiveTab,
  own: (server: Line) => Array<Uint8Array>,
): Promise<Line> {
  const again = await loadingAgain(tab);

  again.tell(welcome(5));
  await taken(tab);
  tab.device.isFull = true;
  again.tell(entries(0, card, ...own(tab.server), byOther));
  await taken(tab);
  expect(tab.problems.at(-1)).toContain("the device is full");
  again.tell(entries(9, card));
  await taken(tab);
  expect(again.state).toBe("closed");
  tab.device.isFull = false;

  return reconnected(tab);
}

test("all own saved cards stay while the log loads again", async () => {
  const tab = await liveTab();

  await tab.client.add(work([create("one")]));
  await tab.client.add(work([create("two")]));
  await tab.client.add(work([set("card", "y", 1)]));

  const again = await withOlderPicture(tab, (server) => [
    ownEntry(server, 1, created("one")),
    ownEntry(server, 2, created("two")),
  ]);

  again.tell(welcome(4));
  again.tell(entries(0, card));
  await taken(tab);
  expect(tab.shows()).toEqual({ card: { x: 0, y: 1 }, one: {}, two: {}, other: {} });
});

test("a card that a restore took away does not stay on the screen", async () => {
  const tab = await liveTab();

  await tab.client.add(work([create("one")]));
  await tab.client.add(work([create("two")]));
  await tab.client.add(work([set("card", "y", 1)]));

  const restored = await withOlderPicture(tab, (server) => [
    ownEntry(server, 1, created("one")),
    ownEntry(server, 2, created("two")),
  ]);

  restored.tell(welcome(1, "A", "restored"));
  restored.tell(entries(0, card));
  await taken(tab);
  expect(tab.shows()).toEqual({ card: { x: 0 } });
});

test("a restored canvas shows no older edit when the device is full", async () => {
  const tab = await liveTab();

  await tab.client.add(work([create("one")]));
  expect(tab.shows()).toEqual({ card: { x: 0 }, one: {} });
  tab.device.isFull = true;

  const restored = await reconnected(tab);

  restored.tell(welcome(1, "A", "restored"));
  restored.tell(entries(0, card));
  await taken(tab);
  expect(sightOf(tab)).toBe("live with card");
  expect(tab.shows(), "while the device is full").toEqual({ card: { x: 0 } });
  tab.device.isFull = false;
  tab.clock.pass(patience.fullMs);
  tellFound(restored, cannotTell);
  await sees(() => statesOf(tab)[0], "unknown");
  expect(tab.shows(), "once it has room").toEqual({ card: { x: 0 } });
});

test("a tab under a new client id that the device did not take reads, and sends nothing", async () => {
  const tab = await liveTab();

  await tab.client.add(work([set("card", "x", 64)]));

  tab.device.isFull = true;
  tab.server.tell(entries(1, ownEntry(tab.server, 1, fieldSet("card", "x", 64, 0, "ann"))));
  await taken(tab);
  expect(statesOf(tab)[0]).toBe("saved");

  const again = await reconnected(tab);

  again.tell(welcome(2, "Z"));
  await taken(tab);
  expect(sightOf(tab)).toBe("live with card");
  await expect(tab.client.add(work([set("card", "x", 65)]))).rejects.toThrow("did not keep");
  expect(wordsOf(again)).toEqual(["hello"]);
  expect(tab.device.kept?.clientId).toBe("A");
  tab.device.isFull = false;
  tab.clock.pass(patience.fullMs);
  await sees(() => tab.device.kept?.clientId, "Z");
});

test("a server that asks for a new connection gets one", async () => {
  const tab = await liveTab();

  tab.server.tell({ case: "reconnect", value: { reason: 1 } });
  await taken(tab);
  expect(tab.server.state).toBe("closed");

  const again = await reconnected(tab);

  expect(wordsOf(again)).toEqual(["hello"]);
  again.tell(welcome(2));
  again.tell(entries(1, second));
  await taken(tab);
  expect(sightOf(tab)).toBe("live with card and second");
});

test("a message of a kind that only a newer server knows is passed over", async () => {
  const tab = await liveTab();

  tab.server.tellBytes(Uint8Array.of(0xc2, 0x3e, 0));
  tab.server.tell(entries(1, second));
  await taken(tab);
  expect(sightOf(tab)).toBe("live with card and second");
});

test("a large compressed message arrives whole", async () => {
  const tab = await liveTab();
  let seed = 7;

  const noise = Uint8Array.from({ length: 50_000 }, () => {
    seed = (seed * 48_271) % 2_147_483_647;

    return seed & 255;
  });

  const large = bytesOf(entry("S2/s", "ann", [created("large", { data: noise })]));
  const message = encodeServerMessage({ kind: entries(1, large) });

  if (!message.ok) {
    throw new Error(`the test made a wrong message: ${message.refusal.field}`);
  }

  const deflate = new Uint8Array(deflateRawSync(message.bytes));

  tab.server.tell({ case: "compressed", value: { size: message.bytes.length, deflate } });
  await taken(tab);
  expect(sightOf(tab)).toBe("live with card and large");
});
