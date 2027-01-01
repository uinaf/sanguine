import type { Browser, Page } from "playwright";
import { expect, onTestFinished, test } from "vite-plus/test";

import { otherSecret } from "../../../packages/access/test/by-hand.ts";
import { launchBrowser } from "../../../tools/launch.ts";
import { profiles } from "../worker/limits.ts";
import {
  assertionFor,
  cookieIn,
  openRestricted,
  signedIn,
  upgrade,
  visit,
} from "./restricted-host.ts";
import type { Restricted } from "./restricted-page.ts";

declare const restricted: Restricted;

const [ann, ben] = ["ann@example.org", "ben@example.org"];

async function launch(): Promise<Browser> {
  const browser = await launchBrowser();

  onTestFinished(() => browser.close());

  return browser;
}

async function draw(page: Page): Promise<string> {
  return page.evaluate(async () => {
    restricted.canvas = await restricted.open();

    return restricted.canvas.you() ?? "";
  });
}

const marks = (page: Page) => page.evaluate(() => restricted.canvas?.marks().toSorted());

const save = (page: Page, ink: string) =>
  page.evaluate((text) => restricted.canvas?.save(text), ink);

const sees = (page: Page, wanted: ReadonlyArray<string>) =>
  expect.poll(() => marks(page), { timeout: 20_000 }).toEqual(wanted);

test("nobody gets a file, a profile or a socket without a good Access assertion", async () => {
  const { origin, ask } = await openRestricted();
  const now = Math.floor(Date.now() / 1000);

  const refused = {
    nothing: "",
    garbage: "a.b.c",
    "another key": assertionFor(ann, {}, true),
    "another person": assertionFor("eve@example.org"),
    "another application": assertionFor(ann, { aud: ["other"] }),
    "another team": assertionFor(ann, { iss: "https://other.cloudflareaccess.com" }),
    "a token that ended": assertionFor(ann, { exp: now - 1 }),
    "a token of the future": assertionFor(ann, { iat: now + 600, nbf: now + 600 }),
    "a token without an end": assertionFor(ann, { exp: undefined }),
    "a service token": assertionFor(ann, { sub: "" }),
    "an organization token": assertionFor(ann, { type: "org" }),
  };

  for (const [name, signed] of Object.entries(refused)) {
    for (const [path, asked] of [
      ["/", {}],
      ["/page.js", {}],
      ["/profile/pass", { method: "POST", headers: { Origin: origin } }],
      ["/presence", { headers: upgrade(origin) }],
      ["/sanguine/canvas/drawing", { headers: upgrade(origin) }],
    ] as const) {
      const { status, headers, text } = await ask(path, { ...asked, signed });

      expect({ name, path, status, text }).toEqual({ name, path, status: 403, text: "" });
      expect(headers["set-cookie"]).toBeUndefined();
    }
  }

  expect((await ask("/", { signed: assertionFor(ann) })).status).toBe(200);

  const other = await ask("/", {
    signed: assertionFor(ann),
    headers: { Host: "other.example.org" },
  });

  expect(other.status).toBe(403);
});

const closed = "This canvas is closed for now. Your strokes are safe. Try again later.";

test("with a secret that is too short, the host serves nobody and says so", async () => {
  const { ask, kill, start } = await openRestricted();

  await kill();
  await start({ PASS_SECRET: "x".repeat(31) });
  expect(await ask("/", { signed: assertionFor(ann) })).toMatchObject({
    status: 503,
    text: closed,
  });
});

test.each(["ORIGIN", "ACCESS_ISSUER", "ACCESS_AUDIENCE", "PASS_SECRET", "TESTERS"])(
  "without %s the host serves nobody and says so",
  async (name) => {
    const { ask } = await openRestricted(name);
    const { status, text } = await ask("/", { signed: assertionFor(ann) });

    expect({ status, text }).toEqual({ status: 503, text: closed });
  },
);

test("a profile is a secure cookie of one tester, and only the own origin uses it", async () => {
  const { origin, ask } = await openRestricted();
  const signed = assertionFor(ann);
  const first = await ask("/", { signed });

  expect(first.headers["set-cookie"]).toEqual([
    expect.stringMatching(
      /^__Host-sanguine-profile=[a-f0-9]{64}; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=2592000$/u,
    ),
  ]);
  expect(first.headers["cache-control"]).toBe("no-store");

  const cookie = cookieIn(first.headers["set-cookie"]);

  expect(cookieIn((await ask("/", { signed, cookie })).headers["set-cookie"])).toBe(cookie);

  const pass = { method: "POST", signed, cookie, headers: { Origin: origin } };

  expect(await ask("/profile/pass", pass)).toMatchObject({
    status: 200,
    headers: { "cache-control": "no-store" },
    text: expect.stringMatching(/^[\w-]+\.[\w-]+\.[\w-]+$/u),
  });

  const socket = { signed, cookie, headers: upgrade(origin) };

  expect((await ask("/presence", socket)).status).toBe(101);
  const named = `/presence?stream=${crypto.randomUUID()}`;
  expect((await ask(named, socket)).status).toBe(101);

  expect((await ask("/sanguine/canvas/drawing", socket)).status).toBe(101);

  const wrong = "__Host-sanguine-profile=0";

  for (const changes of [
    { cookie: "" },
    { cookie: wrong },
    { cookie: `${cookie}; ${wrong}` },
    { signed: assertionFor(ben) },
    { headers: { ...upgrade("https://evil.example.org") } },
  ]) {
    for (const path of ["/presence", named, "/sanguine/canvas/drawing"]) {
      expect((await ask(path, { ...socket, ...changes })).status, path).toBe(403);
    }
  }

  expect((await ask("/profile/pass", { ...pass, signed: assertionFor(ben) })).status).toBe(403);
  expect((await ask("/profile/pass", { ...pass, headers: {} })).status).toBe(403);
  expect((await ask("/", { signed: assertionFor(ben), cookie })).status).toBe(403);
  expect((await ask("/", { signed: assertionFor(ben), cookie })).text).toContain("profile cookie");
  expect((await ask("/sanguine/agents", { signed, cookie })).status).toBe(404);
  expect((await ask("/test/reports", { ...pass })).status).toBe(405);

  for (let count = 1; count < profiles.each; count += 1) {
    expect((await ask("/", { signed })).status).toBe(200);
  }

  expect((await ask("/", { signed })).status).toBe(429);
  expect((await ask("/", { signed })).text).toContain("existing browser");
  expect((await ask("/", { signed: assertionFor(ben) })).status).toBe(200);
});

test("only a call for a pass hears that its own sign-in has ended", async () => {
  const { origin, ask } = await openRestricted();
  const cookie = cookieIn((await ask("/", { signed: assertionFor(ann) })).headers["set-cookie"]);
  const now = Math.floor(Date.now() / 1000);
  const past = { iat: now - 60, nbf: now - 60, exp: now - 1 };
  const signed = assertionFor(ann, past);
  const pass = { method: "POST", signed, cookie, headers: { Origin: origin } };
  const answer = await ask("/profile/pass", pass);

  expect(answer).toMatchObject({
    status: 401,
    text: "",
    headers: { "cache-control": "no-store" },
  });
  expect(answer.headers["set-cookie"]).toBeUndefined();

  for (const [name, changes] of Object.entries({
    "another key": { signed: assertionFor(ann, past, true) },
    "another person": { signed: assertionFor("eve@example.org", past) },
    "another tester": { signed: assertionFor(ben, past) },
    "another subject": { signed: assertionFor(ann, { ...past, sub: "other" }) },
    "another application": { signed: assertionFor(ann, { ...past, aud: ["other"] }) },
    "another team": {
      signed: assertionFor(ann, { ...past, iss: "https://other.cloudflareaccess.com" }),
    },
    "an organization token": { signed: assertionFor(ann, { ...past, type: "org" }) },
    "a token of the future": { signed: assertionFor(ann, { ...past, nbf: now + 600 }) },
    "no profile": { cookie: "" },
    "an unknown profile": { cookie: `__Host-sanguine-profile=${"0".repeat(64)}` },
    "two profiles": { cookie: `${cookie}; __Host-sanguine-profile=0` },
    "no origin": { headers: {} },
    "another origin": { headers: { Origin: "https://evil.example.org" } },
    "another method": { method: "GET" },
  })) {
    const { status, text, headers } = await ask("/profile/pass", { ...pass, ...changes });

    expect({ name, status, text }).toEqual({ name, status: 403, text: "" });
    expect(headers["set-cookie"]).toBeUndefined();
  }

  for (const [path, asked] of [
    ["/", {}],
    ["/page.js", {}],
    ["/presence", { headers: upgrade(origin) }],
    ["/sanguine/canvas/drawing", { headers: upgrade(origin) }],
  ] as const) {
    const { status, headers } = await ask(path, { ...asked, signed, cookie });

    expect({ path, status }).toEqual({ path, status: 403 });
    expect(headers["set-cookie"]).toBeUndefined();
  }

  expect((await ask("/profile/pass", { ...pass, signed: assertionFor(ann) })).status).toBe(200);
});

test("the room hears nobody without a pass of the same profile, and a pass ends", async () => {
  const { origin } = await openRestricted();
  const browser = await launch();
  const page = await visit(browser, origin, assertionFor(ann));
  const other = await visit(browser, origin, assertionFor(ben));
  const knock = (pass: string) => page.evaluate((text) => restricted.knock(text, 15_000), pass);
  const theirs = await other.evaluate(() => restricted.getPass());

  expect(await knock("")).toEqual(["reconnect"]);
  expect(await knock("a.b.c")).toEqual(["reconnect"]);
  expect(await knock(theirs ?? expect.fail("Ben gets no pass"))).toEqual(["reconnect"]);

  const exp = Math.floor(Date.now() / 1000) + 6;

  await page.context().addCookies([signedIn(origin, assertionFor(ann, { exp }))]);

  const heard = await page.evaluate(async () =>
    restricted.knock((await restricted.getPass()) ?? "", 15_000),
  );

  expect(heard[0]).toBe("welcome");
  expect(heard.slice(-2)).toEqual(["passWanted", "reconnect"]);
  expect(Date.now()).toBeGreaterThanOrEqual(exp * 1000 - 1000);
  expect((await page.request.get(origin)).status()).toBe(403);
});

test("a new pass reaches the room, so the page keeps its connection past the end of the old one", async () => {
  const { origin } = await openRestricted();
  const exp = Math.floor(Date.now() / 1000) + 6;
  const page = await visit(await launch(), origin, assertionFor(ann, { exp }));
  let sockets = 0;

  page.on("websocket", () => {
    sockets += 1;
  });
  await draw(page);
  await page.context().addCookies([signedIn(origin, assertionFor(ann))]);
  await expect.poll(() => Date.now(), { timeout: 10_000 }).toBeGreaterThan(exp * 1000 + 500);
  expect(await save(page, "with the new pass")).toBe("saved");
  expect(sockets).toBe(1);
});

test("two profiles draw, see each other, and find every stroke once after a crash and with a new secret", async () => {
  const host = await openRestricted();
  const browser = await launch();
  const first = await visit(browser, host.origin, assertionFor(ann));
  const second = await visit(browser, host.origin, assertionFor(ben));
  const [one, two] = [await draw(first), await draw(second)];

  expect(one).toMatch(/^Visitor-[a-f0-9]{8}$/u);
  expect(two).not.toBe(one);

  const cursor = await second.evaluateHandle(() => {
    const heard: Array<unknown> = [];
    const socket = new WebSocket("/presence");

    socket.addEventListener("message", ({ data }) => heard.push(JSON.parse(String(data))));

    return heard;
  });

  await expect.poll(() => cursor.evaluate((heard) => heard.length)).toBe(1);

  const stroke = crypto.randomUUID();

  const sample = {
    at: [3, 4],
    stroke,
    color: "red",
    trail: [
      [1, 2],
      [3, 4],
    ],
  };

  await first.evaluate((shown) => {
    const socket = new WebSocket("/presence");
    const began = performance.now();

    socket.addEventListener("message", ({ data }) => {
      const { joined } = JSON.parse(String(data));

      if (joined !== undefined) {
        const elapsed = Math.max(0, performance.now() - began - 1000);

        socket.send(JSON.stringify({ connection: joined, elapsed, sample: shown }));
      }
    });
  }, sample);
  await expect
    .poll(() => cursor.evaluate((heard) => heard.at(-1)))
    .toMatchObject({ writer: one, sequence: 1, sample });

  expect(await save(first, "ann 1")).toBe("saved");
  expect(await save(second, "ben 1")).toBe("saved");
  await sees(first, ["ann 1", "ben 1"]);
  await sees(second, ["ann 1", "ben 1"]);

  await host.kill();
  await expect
    .poll(() => first.evaluate(() => restricted.canvas?.state().why), { timeout: 20_000 })
    .not.toBeNull();

  const offline = save(first, "ann offline");

  await expect
    .poll(() => first.evaluate(() => restricted.canvas?.state().state))
    .toBe("on_this_device");
  await host.start({ PASS_SECRET: otherSecret });
  expect(await offline).toBe("saved");

  const all = ["ann 1", "ann offline", "ben 1"];

  await sees(first, all);
  await sees(second, all);
  await first.reload();
  await first.waitForFunction(() => "restricted" in globalThis);
  expect(await draw(first)).toBe(one);
  await sees(first, all);

  const fresh = await visit(browser, host.origin, assertionFor(ann));

  expect([one, two]).not.toContain(await draw(fresh));
  await sees(fresh, all);
});
