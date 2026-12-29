import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtempDisposable, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  decodeServerMessage,
  encodeClientMessage,
  ReconnectReason,
} from "@sanguine.build/proto/v1";
import { parse } from "valibot";
import { expect, test } from "vite-plus/test";
import { WebSocket } from "ws";
import { freePort } from "../../packages/server/test/harness.ts";
import { Delivery, profileSeconds } from "./limits.ts";
import { rehearsal } from "./server.ts";
import { profileCookie } from "./access/cookie.ts";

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
  expect(header.includes("HttpOnly; SameSite=Lax")).toBe(true);
  expect(header).toMatch(/; Max-Age=[1-9]\d*(?:;|$)/u);

  return header.split(";")[0] ?? expect.fail("No visitor cookie");
}

function rotate(url: URL, cookie: string, origin = url.origin) {
  return fetch(new URL("/profile/rotate", url), {
    method: "POST",
    headers: { cookie, origin, "Sec-Fetch-Site": "same-origin", "X-Canvas-Profile": "rotate" },
  });
}

async function refusedRotation(url: URL, cookie: string) {
  const result = await rotate(url, cookie);
  expect(result.status).toBe(403);
  expect(result.headers.has("set-cookie")).toBe(false);
}

async function joinReply(url: URL, cookie: string, keep?: (socket: WebSocket) => void) {
  const socket = new WebSocket(new URL(canvas, url), { origin: url.origin, headers: { cookie } });

  try {
    const first = once(socket, "message");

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

    socket.once("open", () => socket.send(hello.bytes));
    const [bytes] = await first;

    if (!Buffer.isBuffer(bytes)) {
      expect.fail("Missing welcome");
    }

    const reply = decodeServerMessage(bytes);

    if (!reply.ok) {
      expect.fail("Missing room reply");
    }

    return reply.value.kind;
  } finally {
    if (keep) {
      keep(socket);
    } else {
      socket.close();
    }
  }
}

async function writer(url: URL, cookie: string, keep?: (socket: WebSocket) => void) {
  const reply = await joinReply(url, cookie, keep);

  if (reply.case !== "welcome") {
    expect.fail("The room did not welcome the visitor");
  }

  return reply.value.you.id;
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

test("an editing pause blocks unfinished ink even on an existing presence socket", async () => {
  await using folder = await mkdtempDisposable(join(tmpdir(), "multi-"));

  await using room = await rehearsal(
    join(folder.path, "drawing.db"),
    "<main>Ink</main>",
    new Map(),
  );

  const url = new URL(room.url);

  const connect = async () =>
    new WebSocket(new URL("/presence", url), {
      origin: url.origin,
      headers: { cookie: await visit(url) },
    });

  const peer = await connect();

  try {
    await once(peer, "message");
    const sender = await connect();
    const [hello] = await once(sender, "message");
    const joined = parse(Delivery, JSON.parse(String(hello)));

    if (!("joined" in joined)) {
      return expect.fail("Expected a presence connection");
    }

    await room.readOnly(true);
    const first = once(peer, "message");
    sender.send(
      JSON.stringify({
        connection: joined.joined,
        elapsed: 0,
        sample: {
          at: [5, 5],
          color: "red",
          stroke: crypto.randomUUID(),
          trail: [
            [4, 4],
            [5, 5],
          ],
        },
      }),
    );
    sender.close();
    const [message] = await first;
    expect(parse(Delivery, JSON.parse(String(message)))).toMatchObject({ sample: null });
  } finally {
    peer.close();
  }
});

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

test("a legacy profile without a deadline cannot acquire another lifetime on upgrade", async () => {
  await using folder = await mkdtempDisposable(join(tmpdir(), "multi-"));
  const file = join(folder.path, "drawing.db");
  const port = await freePort();
  const { hash, cookie } = profileCookie(port).issue();
  {
    using old = new DatabaseSync(`${file}.profiles.sqlite`);
    old.exec("CREATE TABLE visitor (digest BLOB PRIMARY KEY, writer TEXT NOT NULL UNIQUE) STRICT");
    old.prepare("INSERT INTO visitor VALUES (?, ?)").run(hash, "Visitor-12345678");
  }

  await using room = await rehearsal(file, "<main>Ink</main>", new Map(), port);
  const url = new URL(room.url);
  const key = cookie.split(";")[0] ?? expect.fail();
  await refusedRotation(url, key);
  expect(await admission(url, canvas, key, url.origin)).toBe(403);
  expect(await writer(url, await visit(url))).not.toBe("Visitor-12345678");
});

test("profile expiry survives restart and ends connected drawing and presence tabs", async () => {
  await using folder = await mkdtempDisposable(join(tmpdir(), "multi-"));
  const file = join(folder.path, "drawing.db");
  let now = 1000;
  const begin = (port = 0) => rehearsal(file, "<main>Ink</main>", new Map(), port, () => now);
  await using first = await begin();
  const url = new URL(first.url);
  const cookie = await visit(url);
  const person = await writer(url, cookie);
  await first[Symbol.asyncDispose]();
  now += profileSeconds * 1000 - 1000;
  await using next = await begin(first.port);
  expect(next.url).toBe(url.href);
  const peers = new Set<WebSocket>();
  expect(await writer(url, cookie, (peer) => peers.add(peer))).toBe(person);

  const cursor = new WebSocket(new URL("/presence", url), {
    origin: url.origin,
    headers: { cookie },
  });

  await once(cursor, "message");
  peers.add(cursor);
  const closed = Promise.all([...peers].map((peer) => once(peer, "close")));
  now += 1000;
  await refusedRotation(url, cookie);
  expect(await admission(url, canvas, cookie, url.origin)).toBe(403);
  expect(await admission(url, "/presence", cookie, url.origin)).toBe(403);
  await closed;
  expect((await fetch(url, { headers: { cookie } })).status).toBe(403);
});

test("rotation replaces the credential and keeps the writer and original expiry", async () => {
  await using folder = await mkdtempDisposable(join(tmpdir(), "multi-"));
  let now = 1000;

  await using room = await rehearsal(
    join(folder.path, "drawing.db"),
    "<main>Ink</main>",
    new Map(),
    0,
    () => now,
  );

  const url = new URL(room.url);
  const cookie = await visit(url);
  const peers = new Set<WebSocket>();
  const person = await writer(url, cookie, (socket) => peers.add(socket));
  expect(await writer(url, cookie, (socket) => peers.add(socket))).toBe(person);

  const cursor = new WebSocket(new URL("/presence", url), {
    origin: url.origin,
    headers: { cookie },
  });

  await once(cursor, "message");
  peers.add(cursor);
  const closed = Promise.all([...peers].map((socket) => once(socket, "close")));
  now += 5000;

  expect((await rotate(url, cookie, "https://example.org")).status).toBe(403);
  const response = await rotate(url, cookie);
  expect(response.status).toBe(204);
  await closed;
  const header = response.headers.get("set-cookie") ?? "";
  expect(header).toContain(`Max-Age=${profileSeconds - 5}`);
  const replacement = header.split(";")[0] ?? expect.fail();
  expect(replacement).not.toBe(cookie);
  const late = await fetch(url, { headers: { cookie } });
  expect(late.headers.has("set-cookie")).toBe(false);
  expect(late.status).toBe(403);
  expect(await admission(url, canvas, cookie, url.origin)).toBe(403);
  await refusedRotation(url, cookie);
  expect(await writer(url, replacement)).toBe(person);
  now += profileSeconds * 1000 - 5000;
  await refusedRotation(url, replacement);
});

test("removing one profile ends both tabs and presence, and stays in force after restart", async () => {
  await using folder = await mkdtempDisposable(join(tmpdir(), "multi-"));
  const file = join(folder.path, "drawing.db");
  const startRoom = (port = 0) => rehearsal(file, "<main>Ink</main>", new Map(), port);
  await using room = await startRoom();
  const url = new URL(room.url);
  const cookie = await visit(url);
  const other = await visit(url);
  const survivor = await writer(url, other);
  const peers = new Set<WebSocket>();
  const keep = (peer: WebSocket) => peers.add(peer);
  const person = await writer(url, cookie, keep);
  expect(await writer(url, cookie, keep)).toBe(person);

  const watching = new WebSocket(new URL("/presence", url), {
    origin: url.origin,
    headers: { cookie: other },
  });

  await once(watching, "message");

  const cursor = new WebSocket(new URL("/presence", url), {
    origin: url.origin,
    headers: { cookie },
  });

  keep(cursor);
  await once(cursor, "message");
  const closed = Promise.all([...peers].map((peer) => once(peer, "close")));
  const departure = once(watching, "message");
  const result = await room.remove(person);
  expect(result).toMatchObject({ tag: "stored", position: 1 });
  await closed;
  const [left] = await departure;
  expect(parse(Delivery, JSON.parse(String(left)))).toMatchObject({ writer: person, sample: null });
  expect(watching.readyState).toBe(WebSocket.OPEN);
  watching.close();
  await room[Symbol.asyncDispose]();
  await using next = await startRoom(room.port);
  expect(await next.remove(person)).toEqual(result);
  await refusedRotation(url, cookie);

  if (result.tag !== "stored") {
    expect.fail("Expected a stored removal");
  }

  const replay = (key: string) =>
    fetch(new URL("/replay/1", url), {
      headers: { cookie: key, "Sec-Fetch-Site": "same-origin", "X-Canvas-History": result.history },
    });

  expect((await replay(cookie)).status).toBe(403);
  expect(await (await replay(other)).json()).toEqual({
    position: 1,
    history: result.history,
    marks: [],
  });

  const response = await fetch(url, { headers: { cookie } });
  expect(response.status).toBe(403);
  expect(response.headers.has("set-cookie")).toBe(false);

  for (const path of [canvas, "/presence"]) {
    expect(await admission(url, path, cookie, url.origin)).toBe(403);
  }

  expect(await writer(url, other)).toBe(survivor);
});

test("two tabs race for the last drawing seat and a departure frees it", async () => {
  await using folder = await mkdtempDisposable(join(tmpdir(), "multi-"));

  await using room = await rehearsal(
    join(folder.path, "drawing.db"),
    "<main>Ink</main>",
    new Map(),
  );

  const url = new URL(room.url);
  const cookie = await visit(url);
  const other = await visit(url);
  const tabs: Array<WebSocket> = [];

  try {
    for (let index = 0; index < 15; index++) {
      await writer(url, cookie, (tab) => tabs.push(tab));
    }

    const race = [cookie, other].map((key) => joinReply(url, key, (tab) => tabs.push(tab)));

    const refused = { case: "reconnect", value: { reason: ReconnectReason.full } };
    const replies = await Promise.all(race);
    expect(replies).toHaveLength(2);
    expect(replies).toContainEqual(refused);
    expect(replies.filter((reply) => reply.case === "welcome")).toHaveLength(1);
    const full = await fetch(url);
    expect(full.status).toBe(503);
    expect(full.headers.has("set-cookie")).toBe(false);
    expect(full.headers.get("cache-control")).toBe("no-store");
    expect(await full.text()).toContain("full");
    expect((await fetch(url, { headers: { cookie } })).status).toBe(200);
    expect(await joinReply(url, other)).toEqual(refused);
    const first = tabs[0] ?? expect.fail();
    const closed = once(first, "close");
    first.close();
    await closed;
    await expect
      .poll(async () => (await fetch(url, { headers: { cookie: other } })).status)
      .toBe(200);
    expect(await writer(url, other)).toMatch(/^Visitor-/u);
  } finally {
    for (const tab of tabs) {
      if (tab.readyState === WebSocket.OPEN) {
        tab.close();
      }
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
