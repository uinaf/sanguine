import { ReconnectReason, type ServerMessageKind } from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test } from "vite-plus/test";

import { set } from "../../core/test/words.ts";
import { settle } from "../../room/test/harness.ts";
import { patience } from "../src/budget.ts";
import { openClient } from "../src/client.ts";
import {
  type Line,
  type LiveTab,
  liveTab,
  newTab,
  newWires,
  reconnected,
  sees,
  welcome,
  work,
} from "./harness.ts";

const move = work([set("card", "x", 64)]);

const turnedAway = (reason: ReconnectReason): ServerMessageKind => ({
  case: "reconnect",
  value: { reason },
});

const endOf = ({ state, returns }: Line): string =>
  state === "open" ? "open" : returns ? "comes back" : "goodbye";

test.each<[string, (tab: LiveTab) => Promise<void> | void]>([
  ["cannot read a message", ({ server }) => server.tellBytes(new Uint8Array([255, 255]))],
  ["is told to connect again", ({ server }) => server.tell(turnedAway(ReconnectReason.full))],
  [
    "cannot send",
    async ({ server, client }) => {
      server.isBroken = true;
      await client.add(move);
    },
  ],
])("a page that %s says that it comes back, and does", async (_, happens) => {
  const tab = await liveTab();

  await happens(tab);
  await sees(() => endOf(tab.server), "comes back");
  tab.clock.pass(patience.longestPauseMs);
  expect(endOf(await tab.line(1))).toBe("open");
});

test("a page says that it comes back only once a quiet server has missed its deadline", async () => {
  const { clock, server } = await liveTab();

  await settle();
  clock.pass(patience.quietMs);
  await settle();
  clock.pass(patience.answerMs - 1);
  await settle();
  expect(endOf(server)).toBe("open");
  clock.pass(1);
  await settle();
  expect(endOf(server)).toBe("comes back");
});

test("each try without an answer comes back, and the close of the person is a goodbye", async () => {
  const { client, clock, line, lines } = await newTab();

  for (const attempt of [0, 1, 2]) {
    await line(attempt);
    clock.pass(patience.answerMs - 1);
    await settle();
    expect(endOf(await line(attempt)), `attempt ${attempt}`).toBe("open");
    clock.pass(1);
    await settle();
    clock.pass(patience.longestPauseMs);
  }

  (await line(3)).tell(welcome());
  await sees(() => client.picture().connection, "live");
  await client.close();
  expect(lines.map(endOf)).toEqual(["comes back", "comes back", "comes back", "goodbye"]);
});

test("a page that is too old for its server does not say that it comes back", async () => {
  const tab = await liveTab();
  const next = await reconnected(tab);

  next.tell(turnedAway(ReconnectReason.pageTooOld));
  await sees(() => endOf(next), "goodbye");
});

test("a socket of an app without the new call is closed as before", async () => {
  const { tab, clock, line } = newWires();
  const closes: Array<ReadonlyArray<unknown>> = [];

  const client = await openClient(
    {
      ...tab,
      connect: (listener) => {
        const { send } = tab.connect(listener);

        return { send, close: (...given: ReadonlyArray<unknown>) => void closes.push(given) };
      },
    },
    () => {},
  );

  onTestFinished(client.close);
  await line(0);
  clock.pass(patience.answerMs);
  await settle();
  clock.pass(patience.longestPauseMs);
  await line(1);
  await client.close();
  expect(closes).toEqual([[], []]);
});
