import { once } from "node:events";

import {
  type ClientMessageKind,
  decodeServerMessage,
  encodeClientMessage,
  ReconnectReason,
} from "@sanguine.build/proto/v1";
import { instance, parse } from "valibot";
import { expect, test } from "vite-plus/test";

import { ask, comeIn, freePort, knock, openTab, sees } from "../../server/test/harness.ts";
import { testHost } from "../../server/test/host-suite.ts";
import { startCloudflare } from "./harness.ts";

testHost("on Cloudflare", startCloudflare);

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

test("nobody gets a hold, because the object would forget it at its next start", async () => {
  const port = await freePort();

  await startCloudflare(port);

  const socket = knock({ port, origin: `http://localhost:${port}` });
  const heard: Array<string> = [];

  const say = (kind: ClientMessageKind) => {
    const message = encodeClientMessage({ oldestOpenEdit: 1, kind });

    socket.send(message.ok ? message.bytes : expect.fail("the schema refuses it"));
  };

  socket.binaryType = "arraybuffer";
  socket.on("message", (data) => {
    const message = decodeServerMessage(new Uint8Array(parse(instance(ArrayBuffer), data)));

    heard.push(message.ok ? message.value.kind.case : "damaged");
  });
  await once(socket, "open");
  say({
    case: "hello",
    value: {
      protocol: 5,
      clientId: "",
      historyId: "",
      position: 0,
      pass: "",
      page: new Uint8Array(16),
    },
  });
  await sees(() => heard.includes("welcome"), true);
  say({ case: "hold", value: { grab: 1, objectIds: ["card"], over: false } });
  say({ case: "ping", value: {} });
  await sees(() => heard.includes("pong"), true);
  expect(heard).not.toContain("holdGranted");
});

test("a page that finds no free place hears that the canvas is full", async () => {
  const port = await freePort();

  await startCloudflare(port);

  const come = () => knock({ port, origin: `http://localhost:${port}` });
  const others = Array.from({ length: 512 }, come);

  await Promise.all(others.map((socket) => once(socket, "open")));

  const late = come();

  late.binaryType = "arraybuffer";

  const [data] = await once(late, "message");
  const message = decodeServerMessage(new Uint8Array(parse(instance(ArrayBuffer), data)));

  expect(message).toMatchObject({
    value: { kind: { case: "reconnect", value: { reason: ReconnectReason.full } } },
  });
  others.forEach((socket) => {
    socket.terminate();
  });
});
