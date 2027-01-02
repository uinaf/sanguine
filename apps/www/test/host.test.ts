import type { Browser, Page } from "playwright";
import { expect, onTestFinished, test } from "vite-plus/test";

import { otherSecret } from "../../../packages/access/test/by-hand.ts";
import { launchBrowser } from "../../../tools/launch.ts";
import { cookieIn, firstPass, openHost, upgrade, visit } from "./host.ts";
import type { HostPage } from "./host-page.ts";

declare const hostPage: HostPage;

async function launch(): Promise<Browser> {
  const browser = await launchBrowser();

  onTestFinished(() => browser.close());

  return browser;
}

async function draw(page: Page): Promise<string> {
  return page.evaluate(async () => {
    hostPage.canvas = await hostPage.open();

    return hostPage.canvas.you() ?? "";
  });
}

const marks = (page: Page) => page.evaluate(() => hostPage.canvas?.marks().toSorted());

const save = (page: Page, ink: string) => page.evaluate((text) => hostPage.canvas?.save(text), ink);

const sees = (page: Page, wanted: ReadonlyArray<string>) =>
  expect.poll(() => marks(page), { timeout: 20_000 }).toEqual(wanted);

const closed = "This canvas is closed for now. Your strokes are safe. Try again later.";

test("with a secret that is too short, the host serves nobody and says so", async () => {
  const { ask, kill, start } = await openHost();

  await kill();
  await start({ PASS_SECRET: "x".repeat(31) });
  expect(await ask("/")).toMatchObject({ status: 503, text: closed });
});

test.each(["ORIGIN", "PASS_SECRET"])(
  "without %s the host serves nobody and says so",
  async (name) => {
    const { ask } = await openHost(name);
    const { status, text } = await ask("/");

    expect({ status, text }).toEqual({ status: 503, text: closed });
  },
);

test("everybody gets a profile, a secure cookie that only the own origin uses", async () => {
  const { origin, ask } = await openHost();
  const page = await ask("/");
  expect(page.status).toBe(200);
  expect(page.headers["set-cookie"]).toBeUndefined();
  expect(page.headers["cache-control"]).toBe("no-store");
  expect(page.headers["x-robots-tag"], "search engines may show it").toBeUndefined();
  const first = await ask("/profile/pass", firstPass(origin));

  expect(first.status).toBe(200);
  expect(first.headers["set-cookie"]).toEqual([
    expect.stringMatching(
      /^__Host-sanguine-profile=[a-f0-9]{64}; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=2592000$/u,
    ),
  ]);
  expect(first.headers["cache-control"]).toBe("no-store");
  expect(first.headers["x-robots-tag"], "search engines may show it").toBeUndefined();
  expect((await ask("/", { headers: { Host: "other.example.org" } })).status).toBe(403);

  const cookie = cookieIn(first.headers["set-cookie"]);

  expect((await ask("/", { cookie })).headers["set-cookie"]).toBeUndefined();
  expect(
    cookieIn((await ask("/profile/pass", { ...firstPass(origin), cookie })).headers["set-cookie"]),
  ).toBe(cookie);

  const pass = { method: "POST", cookie, headers: { Origin: origin } };

  expect(await ask("/profile/pass", pass)).toMatchObject({
    status: 200,
    headers: { "cache-control": "no-store" },
    text: expect.stringMatching(/^[\w-]+\.[\w-]+\.[\w-]+$/u),
  });

  const socket = { cookie, headers: upgrade(origin) };
  const named = `/presence?stream=${crypto.randomUUID()}`;
  const sockets = ["/presence", named, "/sanguine/canvas/drawing"];

  for (const path of sockets) {
    expect((await ask(path, socket)).status, path).toBe(101);
  }

  const wrong = "__Host-sanguine-profile=0";

  for (const changes of [
    { cookie: "" },
    { cookie: wrong },
    { cookie: `${cookie}; ${wrong}` },
    { cookie: `__Host-sanguine-profile=${"0".repeat(64)}` },
    { headers: upgrade("https://evil.example.org") },
  ]) {
    for (const path of sockets) {
      expect((await ask(path, { ...socket, ...changes })).status, path).toBe(403);
    }
  }

  expect((await ask("/profile/pass", { ...pass, cookie: "" })).status).toBe(403);
  expect((await ask("/profile/pass", { ...pass, headers: {} })).status).toBe(403);
  expect((await ask("/sanguine/agents", { cookie })).status).toBe(404);
  expect((await ask("/test/reports", pass)).status).toBe(405);

  const other = await ask("/profile/pass", { ...firstPass(origin), cookie: wrong });

  expect(other.status, "a browser with a damaged cookie gets a new one").toBe(200);
  expect(cookieIn(other.headers["set-cookie"])).not.toBe(cookie);
});

test("the room hears nobody without a pass of the same profile, and a pass ends", async () => {
  const { origin, kill, start, endProfiles } = await openHost();
  const browser = await launch();
  const page = await visit(browser, origin);
  const other = await visit(browser, origin);
  const knock = (pass: string) => page.evaluate((text) => hostPage.knock(text, 15_000), pass);
  const theirs = await other.evaluate(() => hostPage.getPass());

  expect(await knock("")).toEqual(["reconnect"]);
  expect(await knock("a.b.c")).toEqual(["reconnect"]);
  expect(await knock(theirs ?? expect.fail("Ben gets no pass"))).toEqual(["reconnect"]);

  const ends = Date.now() + 9000;

  await kill();
  await endProfiles(ends);
  await start();

  const heard = await page.evaluate(async () =>
    hostPage.knock((await hostPage.getPass()) ?? "", 15_000),
  );

  expect(heard[0]).toBe("welcome");
  expect(heard.slice(-2)).toEqual(["passWanted", "reconnect"]);
  expect(Date.now()).toBeGreaterThanOrEqual(ends - 1500);
});

test("a new pass reaches the room, so the page keeps its connection past the end of the old one", async () => {
  const { origin, kill, start, endProfiles } = await openHost();
  const page = await visit(await launch(), origin);
  const ends = Date.now() + 12_000;
  let sockets = 0;

  await kill();
  await endProfiles(ends);
  await start();
  page.on("websocket", () => {
    sockets += 1;
  });
  await draw(page);

  const renewed = await page.request.post(`${origin}/profile/pass`, {
    headers: firstPass(origin).headers,
  });

  expect(renewed.status(), "this renews the profile").toBe(200);
  await expect.poll(() => Date.now(), { timeout: 15_000 }).toBeGreaterThan(ends + 500);
  expect(await save(page, "with the new pass")).toBe("saved");
  expect(sockets).toBe(1);
}, 30_000);

test("two profiles draw, see each other, and find every stroke once after a crash and with a new secret", async () => {
  const host = await openHost();
  const browser = await launch();
  const first = await visit(browser, host.origin);
  const second = await visit(browser, host.origin);
  const [one, two] = [await draw(first), await draw(second)];

  expect(one).toMatch(/^Visitor-[a-f0-9]{8}$/u);
  expect(two).not.toBe(one);

  const cursor = await second.evaluateHandle(() => {
    const heard: Array<unknown> = [];
    const socket = new WebSocket("/presence");

    socket.addEventListener("message", ({ data }) => heard.push(JSON.parse(String(data))));

    return heard;
  });

  await expect.poll(() => cursor.evaluate((heard) => heard.length)).toBe(2);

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
    .poll(() => first.evaluate(() => hostPage.canvas?.state().why), { timeout: 20_000 })
    .not.toBeNull();

  const offline = save(first, "ann offline");

  await expect
    .poll(() => first.evaluate(() => hostPage.canvas?.state().state))
    .toBe("on_this_device");
  await host.start({ PASS_SECRET: otherSecret });
  expect(await offline).toBe("saved");

  const all = ["ann 1", "ann offline", "ben 1"];

  await sees(first, all);
  await sees(second, all);
  await first.reload();
  await first.waitForFunction(() => "hostPage" in globalThis);
  expect(await draw(first)).toBe(one);
  await sees(first, all);

  const fresh = await visit(browser, host.origin);

  expect([one, two]).not.toContain(await draw(fresh));
  await sees(fresh, all);
});
