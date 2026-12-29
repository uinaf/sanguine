import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtempDisposable, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeServerMessage, encodeClientMessage } from "@sanguine.build/proto/v1";
import { parse } from "valibot";
import { expect, test } from "vite-plus/test";
import { WebSocket } from "ws";
import { Delivery } from "./limits.ts";

const canvas = "/sanguine/canvas/drawing";

async function start(file: string, port = "0") {
  const child = fork(new URL("./fixture.ts", import.meta.url), [file, port], { execArgv: [] });
  const ready = Promise.withResolvers<URL>();
  child.once("message", (message) => ready.resolve(new URL(String(message))));
  child.once("error", ready.reject);
  const exited = once(child, "exit");
  child.once("exit", () => ready.reject(new Error("Rehearsal failed to start")));

  return {
    url: await ready.promise,
    async [Symbol.asyncDispose]() {
      child.disconnect();
      const [code] = await exited;
      expect(code).toBe(0);
    },
  };
}

async function visit(url: URL) {
  const response = await fetch(url);
  expect(await response.text()).toBe("<main>Ink</main>");
  const header = response.headers.get("set-cookie") ?? "";
  expect(header.includes("HttpOnly; SameSite=Strict")).toBe(true);
  expect(header).toMatch(/; Max-Age=[1-9]\d*(?:;|$)/u);

  return header.split(";")[0] ?? expect.fail("No visitor cookie");
}

async function writer(url: URL, cookie: string) {
  const socket = new WebSocket(new URL(canvas, url), { origin: url.origin, headers: { cookie } });

  try {
    await once(socket, "open");

    const hello = encodeClientMessage({
      kind: {
        case: "hello",
        value: {
          protocol: 6,
          clientId: "",
          historyId: "",
          position: 0,
          pass: "",
          page: crypto.getRandomValues(new Uint8Array(16)),
        },
      },
      oldestOpenEdit: 1,
    });

    if (!hello.ok) {
      expect.fail("Cannot encode hello");
    }

    socket.send(hello.bytes);
    const [bytes] = await once(socket, "message");

    if (!Buffer.isBuffer(bytes)) {
      expect.fail("Missing welcome");
    }

    const reply = decodeServerMessage(bytes);

    if (!reply.ok || reply.value.kind.case !== "welcome") {
      expect.fail("The room did not welcome the visitor");
    }

    return reply.value.kind.value.you.id;
  } finally {
    socket.close();
  }
}

async function admission(url: URL, path: string, cookie: string, origin?: string) {
  const socket = new WebSocket(new URL(path, url), {
    headers: { cookie, ...(origin && { origin }) },
  });

  const reply = Promise.withResolvers<number>();
  socket.once("unexpected-response", (_, response) => {
    response.resume();
    reply.resolve(response.statusCode ?? 0);
  });
  socket.once("open", () => {
    socket.close();
    reply.resolve(101);
  });
  socket.once("error", reply.reject);

  return reply.promise;
}

async function departure(url: URL, observer: string, visitor: string) {
  const joinPresence = (cookie: string) =>
    new WebSocket(new URL("/presence", url), { origin: url.origin, headers: { cookie } });

  const peer = joinPresence(observer);

  try {
    await once(peer, "message");
    const socket = joinPresence(visitor);
    await once(socket, "message");
    const left = once(peer, "message");
    socket.close();
    const [data] = await left;
    const delivery = parse(Delivery, JSON.parse(String(data)));

    if ("joined" in delivery || delivery.sample !== null) {
      expect.fail("Expected a departure");
    }

    return delivery.writer;
  } finally {
    peer.close();
  }
}

test("two visitors keep distinct writers through a server process restart", async () => {
  await using folder = await mkdtempDisposable(join(tmpdir(), "multi-"));
  const file = join(folder.path, "drawing.db");

  async function firstVisit() {
    await using app = await start(file);
    const { url } = app;
    const ann = await visit(url);
    const bob = await visit(url);
    const first = await writer(url, ann);
    const second = await writer(url, bob);
    expect(first).toMatch(/^Visitor-[a-f0-9]{8}$/u);
    expect(second).not.toBe(first);

    return { ann, bob, first, second, port: url.port };
  }

  const { ann, bob, first, second, port } = await firstVisit();
  await using next = await start(file, port);
  expect(await departure(next.url, ann, bob)).toBe(second);

  for (const [cookie, expected] of [
    [ann, first],
    [bob, second],
  ] as const) {
    const response = await fetch(next.url, { headers: { cookie } });
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(await response.text()).toBe("<main>Ink</main>");
    expect(await writer(next.url, cookie)).toBe(expected);
    const key = cookie.slice(cookie.indexOf("=") + 1);

    for (const path of [file, `${file}.profiles.sqlite`]) {
      expect((await readFile(path)).includes(key)).toBe(false);
    }
  }
});

test("only a local page with a known visitor can join the drawing or presence", async () => {
  await using folder = await mkdtempDisposable(join(tmpdir(), "multi-"));
  await using app = await start(join(folder.path, "drawing.db"));
  const { url } = app;
  const cookie = await visit(url);
  const asset = await fetch(new URL("/ink.js", url));
  expect(asset.headers.get("content-type")).toBe("text/javascript");
  expect(await asset.text()).toBe("draw()");
  expect((await fetch(new URL("/drawing.db.profiles.sqlite", url))).status).toBe(404);
  expect((await fetch(url, { method: "POST" })).status).toBe(403);

  for (const path of [canvas, "/presence"]) {
    expect(await admission(url, path, cookie)).toBe(403);
    expect(await admission(url, path, cookie, "https://example.org")).toBe(403);
    expect(await admission(url, path, "", url.origin)).toBe(403);
    expect(await admission(url, path, `${cookie}!`, url.origin)).toBe(403);
  }

  expect(await admission(url, "/sanguine/canvas/other", cookie, url.origin)).toBe(403);
  const peers: Array<WebSocket> = [];

  try {
    for (let index = 0; index < 16; index++) {
      const socket = new WebSocket(new URL("/presence", url), {
        headers: { cookie },
        origin: url.origin,
      });

      peers.push(socket);
      await once(socket, "message");
    }

    expect(await admission(url, "/presence", cookie, url.origin)).toBe(403);
    expect(await admission(url, canvas, cookie, url.origin)).toBe(101);
  } finally {
    for (const peer of peers) {
      peer.close();
    }
  }
});
