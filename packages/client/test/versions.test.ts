import { ReconnectReason, type ServerMessageKind } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { set } from "../../core/test/words.ts";
import { settle } from "../../room/test/harness.ts";
import { patience } from "../src/budget.ts";
import {
  card,
  edit,
  entries,
  type Line,
  liveTab,
  newDevice,
  newTab,
  reconnected,
  sees,
  taken,
  welcome,
  wordsOf,
  work,
} from "./harness.ts";

const because = (reason: ReconnectReason): ServerMessageKind => ({
  case: "reconnect",
  value: { reason },
});

function turnsAway(line: Line, reason: ReconnectReason): void {
  line.tell(because(reason));
  line.cut();
}

test("a page that is too old tries no more, and its edits go out after it loads again", async () => {
  const tab = await liveTab();
  const { client, clock, device, lines, server } = tab;

  await client.add(work([set("card", "x", 64)]));
  server.cut();
  await client.add(work([set("card", "x", 65)]));
  turnsAway(await reconnected(tab), ReconnectReason.pageTooOld);
  await sees(() => client.picture().tooOld, "page");
  await client.add(work([set("card", "x", 66)]));

  for (let pause = 0; pause < 3; pause += 1) {
    clock.pass(patience.longestPauseMs);
    await settle();
  }

  expect(lines.length, "the connections").toBe(2);
  expect(client.picture().connection).toBe("offline");
  expect([1, 2, 3].map((number) => edit(client, number)?.state)).toEqual(["sent", "open", "open"]);

  const newer = await newTab(newDevice(device.kept));
  const line = await newer.line(0);

  line.tell(welcome(1));
  line.tell(entries(0, card));
  await sees(() => wordsOf(line).slice(0, 4), ["hello", "edit 1", "edit 2", "edit 3"]);
  expect(newer.client.picture().tooOld).toBeUndefined();
});

test("a page goes on trying while the server is too old", async () => {
  const tab = await liveTab();
  const { client } = tab;

  await client.add(work([set("card", "x", 64)]));
  tab.server.cut();
  turnsAway(await reconnected(tab), ReconnectReason.serverTooOld);
  await sees(() => client.picture().tooOld, "server");

  const newer = await reconnected(tab);

  expect(client.picture().tooOld, "before the welcome").toBe("server");
  newer.tell(welcome(1));
  await taken(tab);
  expect(client.picture().tooOld).toBeUndefined();
  expect(wordsOf(newer)).toEqual(["hello", "edit 1"]);
});

test.for(["steppedDown", "tooSlow"] as const)(
  "%s does not make the page too old",
  async (reason) => {
    const tab = await liveTab();

    turnsAway(tab.server, ReconnectReason[reason]);
    await taken(tab);

    const again = await reconnected(tab);

    again.tell(welcome(1));
    await taken(tab);
    expect(tab.client.picture()).toMatchObject({ connection: "live", tooOld: undefined });
  },
);
