import { pageBytes, protocol } from "@sanguine.build/proto/protocol";
import { decodeServerMessage, encodeClientMessage } from "@sanguine.build/proto/v1";
import type { Page } from "playwright";
import { expect, onTestFinished, test } from "vite-plus/test";

import { openHome } from "../../apps/www/test/home-host.ts";
import {
  assertionFor,
  cookieIn,
  openRestricted,
  upgrade,
  visit,
} from "../../apps/www/test/restricted-host.ts";
import type { Restricted } from "../../apps/www/test/restricted-page.ts";
import { launchBrowser } from "../../tools/launch.ts";

declare const restricted: Restricted;

const [ann, ben] = ["ann@example.org", "ben@example.org"];

async function launch() {
  const browser = await launchBrowser();

  onTestFinished(() => browser.close());

  return browser;
}

test("a malformed name cannot take a cursor stream", async () => {
  const { origin, ask } = await openRestricted();
  const signed = assertionFor(ann);
  const cookie = cookieIn((await ask("/", { signed })).headers["set-cookie"]);
  const socket = { signed, cookie, headers: upgrade(origin) };
  const named = `/presence?stream=${crypto.randomUUID()}`;
  expect((await ask(named, socket)).status).toBe(101);

  for (const path of [
    "/presence?stream=",
    "/presence?stream=wrong",
    `${named}&stream=${crypto.randomUUID()}`,
  ]) {
    expect((await ask(path, socket)).status, path).toBe(400);
  }
});

async function connect(page: Page, pass: string, number: number) {
  const hello = encodeClientMessage({
    oldestOpenEdit: 1,
    kind: {
      case: "hello",
      value: {
        ...{ protocol, clientId: "", historyId: "", position: 0, pass },
        page: new Uint8Array(pageBytes).fill(number),
      },
    },
  });

  if (!hello.ok) {
    throw new Error("cannot encode the hello");
  }

  const link = await page.evaluateHandle(
    (bytes) => {
      const socket = new WebSocket("/sanguine/canvas/drawing");
      const first = Promise.withResolvers<Array<number>>();
      socket.binaryType = "arraybuffer";
      socket.onopen = () => socket.send(new Uint8Array(bytes));
      socket.onclose = () => first.resolve([]);
      socket.onmessage = ({ data }: MessageEvent<ArrayBuffer>) =>
        first.resolve([...new Uint8Array(data)]);

      return { socket, first: first.promise };
    },
    [...hello.bytes],
  );

  const bytes = await link.evaluate(({ first }) => first);
  const message = decodeServerMessage(new Uint8Array(bytes));

  return {
    answer: message.ok ? message.value.kind.case : "closed",
    state: () => link.evaluate(({ socket }) => socket.readyState),
    close: (code?: number) => link.evaluate(({ socket }, why) => socket.close(why), code),
  };
}

async function fillProfile(page: Page) {
  const pass = (await page.evaluate(() => restricted.getPass())) ?? expect.fail("no pass");
  const pages = await Promise.all(Array.from({ length: 8 }, (_, i) => connect(page, pass, i + 1)));
  expect(pages.map(({ answer }) => answer)).toEqual(Array(8).fill("welcome"));

  return { pass, pages };
}

test("a full room keeps a returning page’s place until it says goodbye", async () => {
  const { origin } = await openRestricted();
  const browser = await launch();
  const page = await visit(browser, origin, assertionFor(ann));
  const other = await visit(browser, origin, assertionFor(ben));
  const visitor = await visit(browser, origin, assertionFor(ann));
  const { pass, pages } = await fillProfile(page);
  await fillProfile(other);
  const theirs = (await visitor.evaluate(() => restricted.getPass())) ?? expect.fail("no pass");
  const knock = async () => (await connect(visitor, theirs, 1)).answer;

  expect(await knock()).toBe("reconnect");
  await pages[0]!.close(4000);
  await expect.poll(pages[0]!.state).toBe(WebSocket.CLOSED);
  expect(await knock()).toBe("reconnect");
  const same = await connect(page, pass, 1);
  expect(same.answer).toBe("welcome");

  await same.close();
  await expect.poll(same.state).toBe(WebSocket.CLOSED);
  expect(await knock()).toBe("welcome");
});

test("a returning page leaves active cursor streams alone in a full profile", async () => {
  const { origin } = await openRestricted();
  const page = await visit(await launch(), origin, assertionFor(ann));
  const { pass, pages } = await fillProfile(page);

  const streams = await page.evaluateHandle(async () => {
    const all: Array<{ socket: WebSocket; id: string; opened: number }> = [];

    for (let i = 0; i < 8; i++) {
      const socket = new WebSocket("/presence");
      const first = Promise.withResolvers<string>();
      socket.onclose = () => first.reject(new Error("missing cursor stream"));
      socket.onmessage = ({ data }) => first.resolve(JSON.parse(String(data)).joined);
      all.push({ socket, id: await first.promise, opened: performance.now() });
    }

    return all;
  });

  const states = () => streams.evaluate((all) => all.map(({ socket }) => socket.readyState));
  expect((await connect(page, pass, 1)).answer).toBe("welcome");
  await expect.poll(pages[0]!.state).toBe(WebSocket.CLOSED);
  expect(await states()).toEqual(Array(8).fill(WebSocket.OPEN));

  const heard = await streams.evaluateHandle((all) => {
    const { socket, id, opened } = all[0]!;
    const report = { arrived: false };

    all[1]!.socket.onmessage = ({ data }) => {
      if (JSON.parse(String(data)).tab === id) {
        report.arrived = true;
      }
    };

    const elapsed = performance.now() - opened;
    const sample = { at: [1, 2], stroke: null, color: "red", trail: [] };
    socket.send(JSON.stringify({ connection: id, elapsed, sample }));

    return report;
  });

  await expect.poll(() => heard.evaluate(({ arrived }) => arrived)).toBe(true);

  const joined = await page.evaluate(() => {
    const socket = new WebSocket("/presence");
    const next = Promise.withResolvers<boolean>();
    socket.onmessage = () => next.resolve(true);
    socket.onclose = () => next.resolve(false);

    return next.promise;
  });

  expect(joined).toBe(true);
  await expect.poll(states).toContain(WebSocket.CLOSED);
  expect(await states()).toEqual([1, 3, 1, 1, 1, 1, 1, 1]);
});

async function connectCursor(page: Page, id: string) {
  const opened = await page.evaluateHandle(async (stream) => {
    const socket = new WebSocket(`/presence?stream=${stream}`);
    const joined = Promise.withResolvers<boolean>();

    socket.onclose = () => joined.resolve(false);
    socket.onmessage = ({ data }) => joined.resolve(Boolean(JSON.parse(String(data)).joined));

    return { socket, joined: await joined.promise };
  }, id);

  expect(await opened.evaluate(({ joined }) => joined)).toBe(true);

  return () => opened.evaluate(({ socket }) => socket.readyState);
}

test("at the stream limit, a returning cursor replaces its own socket in its own profile", async () => {
  const { origin } = await openRestricted();
  const browser = await launch();
  const first = await visit(browser, origin, assertionFor(ann));
  const second = await visit(browser, origin, assertionFor(ann));
  const ids = Array.from({ length: 8 }, () => crypto.randomUUID());
  const same = ids[6] ?? expect.fail();
  const other = await connectCursor(second, same);
  const sockets = await Promise.all(ids.map((id) => connectCursor(first, id)));
  const again = await connectCursor(first, same);

  const states = () => Promise.all(sockets.map((read) => read()));
  await expect.poll(states).toContain(WebSocket.CLOSED);
  expect(await states()).toEqual([1, 1, 1, 1, 1, 1, 3, 1]);
  expect(await other()).toBe(WebSocket.OPEN);
  expect(await again()).toBe(WebSocket.OPEN);
});

test("a cursor reconnects with the same name until the page is reloaded", async () => {
  const { host, visit } = await openHome();
  const first = await visit("ann@example.org", 1280);
  await first.locator("#controls:not([inert])").waitFor({ state: "attached" });
  await expect.poll(() => first.locator("#save").innerText(), { timeout: 20_000 }).toBe("Saved");
  const page = await first.context().newPage();
  const streams: Array<string | null> = [];

  page.on("websocket", (socket) => {
    const { pathname, searchParams } = new URL(socket.url());

    if (pathname === "/presence") {
      socket.once("framereceived", () => streams.push(searchParams.get("stream")));
    }
  });

  await page.goto(host.origin);
  await expect.poll(() => streams.length).toBe(1);
  const id = streams[0] ?? expect.fail("the cursor has no name");
  expect(id).toMatch(/^[0-9a-f-]{36}$/u);

  const replacement = await page.evaluateHandle(
    (name) => new WebSocket(`/presence?stream=${name}`),
    id,
  );

  await expect.poll(() => streams.length).toBe(3);
  await expect
    .poll(() => replacement.evaluate((socket) => socket.readyState))
    .toBe(WebSocket.CLOSED);
  expect(streams).toEqual([id, id, id]);
  await page.reload();
  await expect.poll(() => streams.length).toBe(4);
  expect(streams[3]).toMatch(/^[0-9a-f-]{36}$/u);
  expect(streams[3]).not.toBe(id);
});

test("a person whose connection to the room breaks is no longer here, although the cursor stream is still open", async () => {
  const { origin } = await openRestricted();
  const browser = await launch();
  const page = await visit(browser, origin, assertionFor(ann));
  const other = await visit(browser, origin, assertionFor(ben));
  const pass = (await page.evaluate(() => restricted.getPass())) ?? expect.fail("no pass");
  const [one, two] = [await connect(page, pass, 1), await connect(page, pass, 2)];

  const stream = await page.evaluateHandle(() => new WebSocket("/presence"));

  const heard = await other.evaluateHandle(() => {
    const counts: Array<number> = [];

    new WebSocket("/presence").onmessage = ({ data }) => {
      const { here } = JSON.parse(String(data));

      if (here !== undefined) {
        counts.push(here.length);
      }
    };

    return counts;
  });

  const now = () => heard.evaluate((counts) => counts.at(-1));

  await expect.poll(now).toBe(2);
  await one.close(4000);
  await expect.poll(one.state).toBe(WebSocket.CLOSED);
  expect(await stream.evaluate(({ readyState }) => readyState), "another tab is open").toBe(1);
  await two.close(4000);
  await expect.poll(now).toBe(1);
  await expect.poll(() => stream.evaluate(({ readyState }) => readyState)).toBe(3);
});
