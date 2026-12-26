import { once } from "node:events";

import {
  type ClientMessageKind,
  decodeServerMessage,
  encodeClientMessage,
  ReconnectReason,
  type ServerMessageKind,
} from "@sanguine.build/proto/v1";
import { smallHost } from "@sanguine.build/room";
import { instance, parse } from "valibot";
import { expect, test } from "vite-plus/test";

import { ask, comeIn, freePort, knock, openTab, sees } from "../../server/test/harness.ts";
import { testHost } from "../../server/test/host-suite.ts";
import { startCloudflare } from "./harness.ts";

testHost("on Cloudflare", (port) => startCloudflare(port));

test("only somebody whom the app knows comes in, and nothing in the address changes who that is", async () => {
  const port = await freePort();
  const { said } = await startCloudflare(port);
  const origin = `http://localhost:${port}`;
  const forged = "as=nobody&person=ann&canvas=plan";

  expect(await comeIn({ port, origin, path: `/sanguine/canvas/plan?${forged}` })).toBe(
    "refused with 403",
  );
  expect((await ask({ port, path: `/sanguine/agents?${forged}` })).status).toBe(403);

  const maker = `/sanguine/agents/Maker?${forged}`;

  expect((await ask({ port, origin, method: "POST", path: maker })).status).toBe(403);
  expect(said()).toBe("");

  const known = "/sanguine/agents/Maker?as=ben&person=ann&agent=Held";

  expect((await ask({ port, origin, method: "POST", path: known })).status).toBe(202);

  const tab = await openTab(port, "weeks");

  await sees(() => tab.picture().objects.size, 30);
  expect([...tab.picture().objects.values()][0]?.fields[0]?.writer).toMatchObject({
    id: "Maker",
    agent: { personId: "ben" },
  });
});

async function openPage(port: number) {
  const socket = knock({ port, origin: `http://localhost:${port}` });
  const heard: Array<ServerMessageKind> = [];

  const say = (kind: ClientMessageKind) => {
    const message = encodeClientMessage({ oldestOpenEdit: 1, kind });

    socket.send(message.ok ? message.bytes : expect.fail("the schema refuses it"));
  };

  socket.binaryType = "arraybuffer";
  socket.on("message", (data) => {
    const message = decodeServerMessage(new Uint8Array(parse(instance(ArrayBuffer), data)));

    heard.push(message.ok ? message.value.kind : expect.fail("the page cannot read it"));
  });
  await once(socket, "open");

  const page = crypto.getRandomValues(new Uint8Array(16));

  say({
    case: "hello",
    value: { protocol: 6, clientId: "", historyId: "", position: 0, pass: "", page },
  });
  await sees(() => heard.length > 0, true);

  return { say, heard, cases: () => heard.map((kind) => kind.case) };
}

test("nobody gets a hold, because the object would forget it at its next start", async () => {
  const port = await freePort();

  await startCloudflare(port);

  const { say, cases } = await openPage(port);

  expect(cases()).toContain("welcome");
  say({ case: "hold", value: { grab: 1, objectIds: ["card"], over: false } });
  say({ case: "ping", value: {} });
  await sees(() => cases().includes("pong"), true);
  expect(cases()).not.toContain("holdGranted");
});

test("a page that finds no free place hears that the canvas is full", async () => {
  const port = await freePort();

  await startCloudflare(port);

  const welcomed: Array<string> = [];

  for (let group = 0; group < smallHost.memory.connections / 64; group += 1) {
    const pages = await Promise.all(Array.from({ length: 64 }, () => openPage(port)));

    welcomed.push(...pages.flatMap(({ heard: [first] }) => first?.case ?? []));
  }

  expect(new Set(welcomed)).toEqual(new Set(["welcome"]));
  expect((await openPage(port)).heard).toEqual([
    { case: "reconnect", value: { reason: ReconnectReason.full } },
  ]);
});

test("a page that comes while the room opens, and finds no free place, hears that the canvas is full", async () => {
  const port = await freePort();

  await startCloudflare(port, "opening.ts");

  const come = () => knock({ port, origin: `http://localhost:${port}` });

  await once(come(), "open");

  const late = come();
  const heard: Array<unknown> = [];

  late.binaryType = "arraybuffer";
  late.on("message", (data) => {
    const message = decodeServerMessage(new Uint8Array(parse(instance(ArrayBuffer), data)));

    heard.push(message.ok ? message.value.kind : "damaged");
  });
  await once(late, "close");
  expect(heard).toEqual([{ case: "reconnect", value: { reason: ReconnectReason.full } }]);
});
