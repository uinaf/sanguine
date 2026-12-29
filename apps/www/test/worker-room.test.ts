import { readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { array, object, parse, string } from "valibot";
import { chromium, type BrowserContext, type Page } from "playwright";
import { admission, joinReply } from "../../../lab/multi/admission.ts";
import { expect, test } from "vite-plus/test";
import { startCloudflare, type PageFile } from "../../../packages/cloudflare/test/harness.ts";
import { freePort } from "../../../packages/server/test/harness.ts";
import { joinRoom, site, siteFolder } from "./measure-site.ts";
import { picture } from "./website-drawing.ts";
import { identityFor } from "../../../packages/access/test/identity.ts";

test.each([
  { split: false, enabled: false },
  { split: false, enabled: true },
  { split: true, enabled: false },
  { split: true, enabled: true },
])(
  "signed owner commands in workerd with separate Worker: $split, actions enabled: $enabled",
  async ({ split, enabled }) => {
    const port = await freePort();
    const issuer = "https://example.cloudflareaccess.com";
    const origin = "https://example.org";
    const audience = "drawing";
    const email = "owner@example.org";
    const identity = await identityFor(issuer, audience);
    await using dir = await siteFolder();
    const { html, page } = await website(dir.path);
    const access = resolve(import.meta.dirname, "../../../lab/multi/access");

    const owner = {
      OWNER_ORIGIN: origin,
      ACCESS_ISSUER: issuer,
      ACCESS_AUDIENCE: audience,
      OWNER_EMAIL: email,
      ...(enabled && { OWNER_ACTIONS: "enabled" }),
    };

    const room = await startCloudflare(
      port,
      resolve(access, split ? "visitors.ts" : "owner-fixture.ts"),
      {
        page,
        ...(split && {
          operator: { file: resolve(access, "operator.ts"), origin, secrets: owner },
        }),
        outbound: new Map([[`${issuer}/cdn-cgi/access/certs`, await identity.keys().text()]]),
        secrets: {
          HTML: Buffer.from(html).toString("base64"),
          ...(!split && owner),
        },
      },
    );

    const decision = crypto.randomUUID();
    const token = await identity.sign(email);

    const post = (path: string, assertion = token, headers: Record<string, string> = {}) =>
      fetch(`http://localhost:${port}/${path}`, {
        method: "POST",
        headers: {
          Origin: origin,
          "Sec-Fetch-Site": "same-origin",
          "Cf-Access-Jwt-Assertion": assertion,
          "X-Decision": decision,
          ...headers,
        },
      });

    expect((await post("test/pause")).status).toBe(403);
    expect((await post("operator/audit", "")).status).toBe(403);
    expect((await post("operator/pause", await identity.sign("visitor@example.org"))).status).toBe(
      403,
    );
    expect((await post("operator/reports")).status).toBe(200);
    expect((await post("operator/audit")).status).toBe(200);
    expect(await (await post("operator/audit")).json()).toEqual([]);
    await using browser = await chromium.launch();
    const landing = `http://localhost:${port}/operator`;
    const ownerPage = await browser.newPage();
    ownerPage.setDefaultTimeout(8000);
    expect((await ownerPage.goto(landing))?.status()).toBe(403);
    await ownerPage.setExtraHTTPHeaders({ "Cf-Access-Jwt-Assertion": token });

    for (const path of ["reports", "audit"]) {
      const returned = await ownerPage.goto(`${landing}/${path}`);
      expect(returned?.status()).toBe(200);
      expect(ownerPage.url()).toBe(landing);
      expect(returned?.request().redirectedFrom()?.method()).toBe("GET");
    }

    async function readOwner(path: "reports" | "audit") {
      const label = path === "reports" ? "Open reports" : "View audit log";
      expect((await ownerPage.goto(landing))?.status()).toBe(200);
      const reply = ownerPage.waitForResponse(`${landing}/${path}`);
      await ownerPage.getByRole("button", { name: label }).click();
      const response = await reply;
      expect(await response.request().headerValue("sec-fetch-site")).toBe("same-origin");
      expect(await response.request().headerValue("origin")).toBe(`http://localhost:${port}`);
      expect(response.status()).toBe(200);

      const result: unknown = await response.json();

      return result;
    }

    expect(await readOwner("reports")).toEqual([]);
    expect(await readOwner("audit")).toEqual([]);
    const tab = await browser.newPage();
    tab.setDefaultTimeout(8000);
    const visitor = await joinRoom(tab, `http://localhost:${port}`);
    await tab.mouse.move(120, 245);
    await tab.mouse.down();
    await tab.mouse.move(195, 255);
    await tab.mouse.up();
    await tab.getByText("Saved", { exact: true }).waitFor();
    const stroke = (await picture(tab))[0] ?? expect.fail();
    await tab.locator('[data-tool="select"]').click();
    await tab.mouse.click(155, 250);
    await tab.locator("#menu").click();
    await tab.getByRole("button", { name: "Report selected stroke" }).click();
    await tab.getByText("Stroke reported.", { exact: true }).waitFor();
    const queue = await (await post("operator/reports")).json();
    const key = encodeURIComponent(stroke.id);
    expect(queue).toMatchObject([{ reporter: visitor, author: visitor, position: 1, stroke: key }]);
    expect(await readOwner("reports")).toEqual(queue);
    const [report] = parse(array(object({ history: string() })), queue);
    expect((await post("operator/pause")).status).toBe(enabled ? 204 : 403);

    if (enabled) {
      await tab.getByText("View only", { exact: true }).waitFor();
    }

    await room.kill();
    await room.start();
    const retry = await post("operator/pause");
    expect(retry.status).toBe(enabled ? 204 : 403);

    if (enabled) {
      expect(retry.headers.get("X-Canvas-State")).toBe("paused");
    }

    expect(await (await post("operator/audit")).json()).toEqual(
      enabled ? [expect.objectContaining({ decision, action: "pause", actor: "owner" })] : [],
    );

    const decisions = [{ decision, action: "pause", actor: "owner", target: "" }];

    const decide = (command: string, headers: Record<string, string> = {}) => {
      const id = crypto.randomUUID();
      decisions.push({
        decision: id,
        action: command,
        actor: "owner",
        target: headers["X-Report"] ?? headers["X-Canvas-Stroke"] ?? "",
      });

      return post(`operator/${command}`, token, { "X-Decision": id, ...headers });
    };

    expect((await decide("remove-ink", { "X-Canvas-Stroke": key })).status).toBe(
      enabled ? 204 : 403,
    );
    await expect.poll(() => picture(tab), { timeout: 8000 }).toEqual(enabled ? [] : [stroke]);
    expect(
      (await decide("resolve", { "X-Report": JSON.stringify([visitor, report?.history, 1, key]) }))
        .status,
    ).toBe(enabled ? 204 : 403);
    expect((await decide("resume")).status).toBe(enabled ? 204 : 403);
    expect(await (await post("operator/audit")).json()).toMatchObject(enabled ? decisions : []);
    expect(await readOwner("audit")).toMatchObject(enabled ? decisions : []);
    await ownerPage.close();
    expect(await (await post("operator/reports")).json()).toEqual(enabled ? [] : queue);
    await tab.reload();
    await tab.getByText("Saved", { exact: true }).waitFor();
    expect(await picture(tab)).toEqual(enabled ? [] : [stroke]);
  },
);

async function watchPresence(page: Page) {
  const probe = await page.evaluateHandle(() => new WebSocket("/presence"));
  await expect.poll(() => probe.evaluate((socket) => socket.readyState)).toBe(1);

  return () =>
    expect.poll(() => probe.evaluate((socket) => socket.readyState), { timeout: 8000 }).toBe(3);
}

async function refused(profile: BrowserContext, origin: string) {
  const [cookie] = await profile.cookies(origin);

  if (!cookie) {
    expect.fail("Expected the original cookie");
  }

  expect(
    await admission(new URL(origin), "/presence", `${cookie.name}=${cookie.value}`, origin),
  ).toBe(403);
  expect(
    await admission(
      new URL(origin),
      "/sanguine/canvas/drawing",
      `${cookie.name}=${cookie.value}`,
      origin,
    ),
  ).toBe(403);
  const response = await profile.request.get(origin, { headers: { "Sec-Fetch-Dest": "document" } });
  expect(response.status()).toBe(403);
  expect(response.headers()["set-cookie"]).toBeUndefined();
}

async function website(dir: string) {
  const { html, assets } = await site(resolve(dir, "site"));
  const page = new Map<string, PageFile>();

  for (const [path, asset] of assets) {
    page.set(path, { type: asset.contentType, body: asset.body });
  }

  return { page, html };
}

async function start(dir: string, operator?: string, short = false) {
  const port = await freePort();
  const origin = `http://localhost:${port}`;
  const { page, html } = await website(dir);

  const room = await startCloudflare(
    port,
    resolve(
      import.meta.dirname,
      "../../../lab/multi/access",
      operator ? "operator-fixture.ts" : "worker.ts",
    ),
    {
      page,
      secrets: {
        HTML: Buffer.from(html).toString("base64"),
        ...(short && { SHORT_PROFILE: "yes" }),
        ...(operator && { TEST_OPERATOR: operator }),
      },
    },
  );

  return { room, origin, port };
}

test("workerd limits presence separately and frees a place after an oversized sample", async () => {
  await using dir = await siteFolder();
  const { origin } = await start(dir.path);
  await using browser = await chromium.launch();
  const page = await browser.newPage();
  await page.route("**/*.js", (route) => route.abort());
  await page.goto(origin);
  const cookie = (await page.context().cookies(origin))[0] ?? expect.fail();
  const header = `${cookie.name}=${cookie.value}`;

  const clients = await page.evaluateHandle(() =>
    Array.from({ length: 16 }, () => new WebSocket("/presence")),
  );

  await expect
    .poll(
      () =>
        clients.evaluate(
          (sockets) => sockets.filter((socket) => socket.readyState === WebSocket.OPEN).length,
        ),
      { timeout: 8000 },
    )
    .toBe(16);
  expect(await admission(new URL(origin), "/presence", header, origin)).toBe(403);
  expect((await joinReply(new URL(origin), header)).case).toBe("welcome");
  await clients.evaluate((sockets) => sockets[0]?.send(JSON.stringify("é".repeat(4096))));
  await expect.poll(() => clients.evaluate((sockets) => sockets[0]?.readyState)).toBe(3);
  expect(await admission(new URL(origin), "/presence", header, origin)).toBe(101);
});

test("workerd admits a waiting profile when one of sixteen drawing sockets closes", async () => {
  await using dir = await siteFolder();
  const key = crypto.randomUUID();
  const { origin, room } = await start(dir.path, key);
  await using browser = await chromium.launch();
  const seated = await browser.newPage();
  const waiting = await browser.newPage();
  expect((await waiting.request.get(origin)).status()).toBe(200);
  const writer = await joinRoom(seated, origin);
  await seated.mouse.move(120, 245);
  await seated.mouse.down();
  await seated.mouse.move(175, 255);
  await seated.mouse.up();
  await seated.getByText("Saved", { exact: true }).waitFor({ timeout: 8000 });
  const [cookie] = await seated.context().cookies(origin);

  if (!cookie) {
    expect.fail("Missing profile");
  }

  using seats = new DisposableStack();
  const close: Array<() => void> = [];

  for (let i = 0; i < 15; i++) {
    const reply = await joinReply(new URL(origin), `${cookie.name}=${cookie.value}`, (socket) => {
      seats.defer(() => socket.close());
      close.push(() => socket.close());
    });

    expect(reply.case).toBe("welcome");
  }

  for (const headers of [{}, { "X-Canvas-Visit": "document" }]) {
    const first = await fetch(origin, { headers });
    expect(first.status).toBe(503);
    expect(first.headers.get("set-cookie")).toBeNull();
    expect(first.headers.get("cache-control")).toBe("no-store");
    expect(await first.text()).toBe("The drawing is full. Try again when a tab closes.");
  }

  const busy = seated.waitForResponse("**/undo/1");
  await seated.locator("#undo").click();
  expect((await busy).status()).toBe(429);
  await seated.getByText("Undo busy. Try again.", { exact: true }).waitFor({ timeout: 8000 });
  expect(await seated.locator("#undo").isEnabled()).toBe(true);
  await waiting.goto(origin);
  await waiting.getByText("Room full. Retrying…", { exact: true }).waitFor({ timeout: 8000 });
  close[0]?.();
  const label = waiting.locator('#save[data-writer^="Visitor-"]');
  await label.waitFor({ timeout: 8000 });
  expect(await label.getAttribute("data-writer")).not.toBe(writer);
  await waiting.close();
  const held = await holdReads(origin, key);
  const retry = seated.waitForResponse("**/undo/1");
  await seated.locator("#undo").click();

  try {
    await expect.poll(held.waiting).toBe(1);
    expect((await fetch(origin)).status).toBe(503);
  } finally {
    await held.release();
  }

  expect((await retry).status()).toBe(204);
  await expect.poll(() => picture(seated)).toEqual([]);
  await room.kill();
  using db = new DatabaseSync(await profileFile(room.folder), { readOnly: true });
  expect(db.prepare("SELECT count(*) AS profiles FROM visitor").get()).toEqual({ profiles: 2 });
});

async function holdReads(origin: string, key: string) {
  const control = (action: string) =>
    fetch(`${origin}/test/${action}-reads`, {
      method: "POST",
      headers: { "X-Test-Operator": key },
    });

  expect((await control("hold")).status).toBe(204);

  return {
    waiting: async () => Number(await (await control("waiting")).text()),
    release: async () => {
      expect((await control("release")).status).toBe(204);
    },
  };
}

test("workerd rechecks the profile after delayed undo and replay reads", async () => {
  await using dir = await siteFolder();
  const key = crypto.randomUUID();
  const { origin, room } = await start(dir.path, key);
  await using browser = await chromium.launch();
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const writer = await joinRoom(page, origin);
  await page.mouse.move(120, 245);
  await page.mouse.down();
  await page.mouse.move(190, 260);
  await page.mouse.up();
  await page.getByText("Saved", { exact: true }).waitFor();
  const original = await picture(page);
  expect(original).toHaveLength(1);

  const { waiting, release } = await holdReads(origin, key);
  const pending = page.waitForRequest("**/undo/1");
  const response = page.waitForResponse("**/undo/1");
  await page.locator("#undo").click();
  const history = (await pending).headers()["x-canvas-history"] ?? expect.fail();
  const headers = { "X-Canvas-History": history, Origin: origin, "Sec-Fetch-Site": "same-origin" };
  const replay = () => page.request.get(`${origin}/replay/1`, { headers, timeout: 10_000 });
  const first = replay();
  const second = replay();

  try {
    await expect.poll(waiting).toBe(3);
    expect((await replay()).status()).toBe(429);

    const report = await page.request.post(`${origin}/reports/1`, {
      headers: { ...headers, "X-Canvas-Stroke": original[0]?.id ?? expect.fail() },
    });

    expect(report.status()).toBe(429);
    expect((await page.request.post(`${origin}/undo/1`, { headers })).status()).toBe(429);

    const rotated = await page.request.post(`${origin}/profile/rotate`, {
      headers: { ...headers, "X-Canvas-Profile": "rotate" },
    });

    expect(rotated.status()).toBe(204);
    const returning = await page.context().newPage();
    expect(await joinRoom(returning, origin)).toBe(writer);
    await expect.poll(() => picture(returning)).toEqual(original);
  } finally {
    await release();
  }

  expect((await response).status()).toBe(403);

  for (const reply of await Promise.all([first, second])) {
    expect(reply.status()).toBe(409);
    expect(await reply.text()).toBe("");
  }

  expect(await waiting()).toBe(0);
  expect(await (await replay()).json()).toMatchObject({ position: 1, marks: [{ writer }] });
  await room.kill();
  await room.start();
  await page.reload();
  await expect.poll(() => picture(page)).toEqual(original);
});

test("a pause and resume cancel both pending undos even after the visitors reconnect", async () => {
  await using dir = await siteFolder();
  const key = crypto.randomUUID();
  const { origin, room } = await start(dir.path, key);
  await using browser = await chromium.launch();
  const tabs = await Promise.all([browser.newPage(), browser.newPage(), browser.newPage()]);

  for (const [index, page] of tabs.entries()) {
    page.setDefaultTimeout(8000);
    await joinRoom(page, origin);
    const y = 220 + index * 50;
    await page.mouse.move(120, y);
    await page.mouse.down();
    await page.mouse.move(190, y + 15);
    await page.mouse.up();
    await page.getByText("Saved", { exact: true }).waitFor();
  }

  const [ann, ben, cam] = tabs;
  const original = await picture(cam);
  expect(original).toHaveLength(3);
  const keep = await cam.locator("#save").getAttribute("data-writer");
  const remaining = original.filter((mark) => mark.writer === keep);
  expect(remaining).toHaveLength(1);

  const decide = (action: string) =>
    fetch(`${origin}/test/${action}`, {
      method: "POST",
      headers: { "X-Test-Operator": key, "X-Decision": crypto.randomUUID() },
    });

  const held = await holdReads(origin, key);
  const pending = ann.waitForRequest("**/undo/1");
  const first = ann.waitForResponse("**/undo/1");
  const second = ben.waitForResponse("**/undo/2");

  try {
    await Promise.all([ann.locator("#undo").click(), ben.locator("#undo").click()]);
    await expect.poll(held.waiting).toBe(2);
    const history = (await pending).headers()["x-canvas-history"] ?? expect.fail();

    const headers = {
      "X-Canvas-History": history,
      Origin: origin,
      "Sec-Fetch-Site": "same-origin",
    };

    expect((await cam.request.post(`${origin}/undo/3`, { headers, timeout: 3000 })).status()).toBe(
      429,
    );
    expect((await decide("pause")).status).toBe(204);
    await Promise.all(tabs.map((page) => page.getByText("View only", { exact: true }).waitFor()));
    expect((await decide("resume")).status).toBe(204);
    await Promise.all(tabs.map((page) => page.locator("#studio:not([inert])").waitFor()));
    await expect.poll(held.waiting).toBe(2);
  } finally {
    await held.release();
  }

  expect((await first).status()).toBe(403);
  expect((await second).status()).toBe(403);
  await room.kill();
  await room.start();
  const fresh = await browser.newPage();
  await joinRoom(fresh, origin);
  expect(await picture(fresh)).toEqual(original);

  const retry = Promise.all([ann.waitForResponse("**/undo/1"), ben.waitForResponse("**/undo/2")]);
  await Promise.all([ann.locator("#undo").click(), ben.locator("#undo").click()]);
  expect((await retry).map((reply) => reply.status())).toEqual([204, 204]);
  await expect.poll(() => picture(fresh)).toEqual(remaining);
});

test("only the operator can pause workerd and a delayed retry cannot undo a resume", async () => {
  await using dir = await siteFolder();
  const key = crypto.randomUUID();
  const { room, origin } = await start(dir.path, key);
  await using browser = await chromium.launch();
  const ann = await browser.newPage();
  const ben = await browser.newPage();
  const writer = await joinRoom(ann, origin);
  await joinRoom(ben, origin);
  const pause = crypto.randomUUID();
  const resume = crypto.randomUUID();

  const decide = (operator: string, action: string, id: string) =>
    fetch(`${origin}/test/${action}`, {
      method: "POST",
      headers: { "X-Test-Operator": operator, "X-Decision": id },
    });

  expect((await decide("unknown", "pause", pause)).status).toBe(403);
  let x = 110;
  const cursor = ben.locator(`[data-peer="${writer}"]`);
  await expect
    .poll(
      async () => {
        await ann.mouse.move(x++, 215);

        return cursor.count();
      },
      { timeout: 8000 },
    )
    .toBe(1);
  const pending = await Promise.all([decide(key, "pause", pause), decide(key, "pause", pause)]);

  for (const response of pending) {
    expect(response.status).toBe(204);
    expect(response.headers.get("X-Canvas-State")).toBe("paused");
  }

  await cursor.waitFor({ state: "detached", timeout: 2000 });

  for (const page of [ann, ben]) {
    await page.getByText("View only", { exact: true }).waitFor({ timeout: 8000 });
    expect(await page.locator("#studio[inert]").count()).toBe(1);
  }

  await room.kill();
  await room.start();
  expect(await joinRoom(ann, origin)).toBe(writer);
  await ann.getByText("View only", { exact: true }).waitFor({ timeout: 8000 });
  expect((await decide(key, "resume", pause)).status).toBe(409);
  expect((await decide(key, "resume", resume)).status).toBe(204);
  const late = await decide(key, "pause", pause);
  expect(late.status).toBe(204);
  expect(late.headers.get("X-Canvas-State")).toBe("drawing");
  await ann.getByText("Connected", { exact: true }).waitFor({ timeout: 8000 });
  await ann.mouse.move(123, 243);
  await ann.mouse.down();
  await ann.mouse.move(160, 250);
  await ann.mouse.up();
  await ann.getByText("Saved", { exact: true }).waitFor({ timeout: 8000 });
  await expect.poll(() => picture(ben)).toEqual(await picture(ann));
  expect((await decide("unknown", "audit", "")).status).toBe(403);
  expect(await (await decide(key, "audit", "")).json()).toMatchObject([
    { decision: pause, action: "pause", actor: "owner", at: expect.any(Number) },
    { decision: resume, action: "resume", actor: "owner", at: expect.any(Number) },
  ]);
});

test("workerd lets each visitor undo only their own stroke", async () => {
  await using dir = await siteFolder();
  const { origin, room } = await start(dir.path);
  await using browser = await chromium.launch();
  const ann = await browser.newPage();
  const ben = await browser.newPage();
  const author = await joinRoom(ann, origin);
  const peer = await joinRoom(ben, origin);

  for (const [page, y] of [
    [ann, 245],
    [ben, 310],
  ] as const) {
    page.setDefaultTimeout(8000);
    await page.mouse.move(120, y);
    await page.mouse.down();
    await page.mouse.move(190, y + 12);
    await page.mouse.up();
    await page.getByText("Saved", { exact: true }).waitFor();
  }

  await expect.poll(() => picture(ann)).toHaveLength(2);
  const marks = await picture(ann);
  const other = marks.find((mark) => mark.writer === peer) ?? expect.fail();
  expect(marks.some((mark) => mark.writer === author)).toBe(true);
  const response = ann.waitForResponse("**/undo/1");
  await ann.locator("#undo").click();
  const saved = await response;
  expect(saved.status()).toBe(204);
  const history = saved.request().headers()["x-canvas-history"] ?? expect.fail();
  const headers = { "X-Canvas-History": history, Origin: origin, "Sec-Fetch-Site": "same-origin" };
  expect((await ann.request.post(`${origin}/undo/1`, { headers })).status()).toBe(409);
  expect((await ann.request.post(`${origin}/undo/2`, { headers })).status()).toBe(409);
  expect(
    (
      await ben.request.post(`${origin}/undo/2`, {
        headers: { ...headers, Origin: "https://example.org" },
      })
    ).status(),
  ).toBe(403);

  for (const page of [ann, ben]) {
    await expect.poll(() => picture(page)).toEqual([other]);
  }

  await ben.locator('[data-tool="select"]').click();
  const selected = ben.locator(`[data-mark="${other.id}"]`);
  await selected.press("Enter");
  await selected.press("Shift+ArrowRight");
  await expect.poll(async () => (await picture(ann))[0]?.ink.x).toBe(other.ink.x + 10);
  await ben.getByText("Saved", { exact: true }).waitFor();
  const moved = await picture(ann);
  await selected.press("Delete");
  await expect.poll(() => picture(ann)).toEqual([]);
  await ben.locator("#undo").click();
  await expect.poll(() => picture(ann)).toEqual(moved);
  await ben.locator("#undo").click();
  await expect.poll(() => picture(ann)).toEqual([other]);

  await room.kill();
  await room.start();
  const fresh = await browser.newPage();
  await joinRoom(fresh, origin);
  expect(await picture(fresh)).toEqual([other]);
});

test("leaving a held replay returns to live ink and frees both seeks after the read finishes", async () => {
  await using dir = await siteFolder();
  const key = crypto.randomUUID();
  const { origin } = await start(dir.path, key);
  await using browser = await chromium.launch();
  const page = await browser.newPage();
  const peer = await browser.newPage();
  page.setDefaultTimeout(8000);
  peer.setDefaultTimeout(8000);
  await joinRoom(page, origin);
  await joinRoom(peer, origin);

  const draw = async (y: number) => {
    await peer.mouse.move(110, y);
    await peer.mouse.down();
    await peer.mouse.move(190, y + 5);
    await peer.mouse.up();
    await peer.getByText("Saved", { exact: true }).waitFor();
  };

  await draw(245);
  await expect.poll(() => picture(page)).toHaveLength(1);
  const held = await holdReads(origin, key);
  const requested = page.waitForRequest("**/replay/1");

  try {
    const failed = page.waitForEvent("requestfailed", (req) => req.url() === `${origin}/replay/1`);
    await page.locator("#menu").click();
    await page.getByRole("button", { name: "Replay", exact: true }).click();
    await expect.poll(held.waiting).toBe(1);
    await draw(315);
    const original = await picture(peer);
    expect(original).toHaveLength(2);
    await page.getByRole("button", { name: "Return to live" }).click();
    expect((await failed).failure()?.errorText).toContain("ABORTED");
    await expect.poll(() => picture(page)).toEqual(original);
  } finally {
    await held.release();
  }

  await expect.poll(held.waiting).toBe(0);
  const history = (await requested).headers()["x-canvas-history"] ?? expect.fail();
  const next = await holdReads(origin, key);

  const requests = Promise.all(
    [1, 2].map((position) =>
      page.request.get(`${origin}/replay/${position}`, {
        headers: { "X-Canvas-History": history, "Sec-Fetch-Site": "same-origin" },
      }),
    ),
  );

  try {
    await expect.poll(next.waiting).toBe(2);
  } finally {
    await next.release();
  }

  expect((await requests).map((reply) => reply.status())).toEqual([200, 200]);
  await page.locator("#menu").click();
  await page.getByRole("button", { name: "Replay", exact: true }).click();
  await page.getByText("Replay · 2", { exact: true }).waitFor();
  expect(await picture(page)).toEqual(await picture(peer));
});

test("replay retries a busy position once and cancels when the visitor moves on", async () => {
  await using dir = await siteFolder();
  const { origin } = await start(dir.path);
  await using browser = await chromium.launch();
  const tab = await browser.newPage();
  tab.setDefaultTimeout(8000);
  await joinRoom(tab, origin);
  await tab.mouse.move(120, 245);
  await tab.mouse.down();
  await tab.mouse.move(195, 255);
  await tab.mouse.up();
  await tab.getByText("Saved", { exact: true }).waitFor();
  const requests: Array<string> = [];
  await tab.route("**/replay/*", async (route) => {
    const path = new URL(route.request().url()).pathname;
    requests.push(path);

    if (requests.length === 2 || requests.length === 4) {
      await route.continue();
    } else {
      await route.fulfill({ status: 429 });
    }
  });
  await tab.locator("#menu").click();
  await tab.getByRole("button", { name: "Replay", exact: true }).click();
  const latest = tab.getByText("Replay · 1", { exact: true });
  await latest.waitFor();
  expect(requests).toEqual(["/replay/1", "/replay/1"]);
  const now = Date.now();
  await tab.clock.install({ time: now });
  await tab.clock.pauseAt(now + 1000);
  const slider = tab.getByRole("slider", { name: "Replay position" });
  const busy = tab.waitForResponse("**/replay/0");
  await slider.press("ArrowLeft");
  expect((await busy).status()).toBe(429);
  await slider.press("ArrowRight");
  await latest.waitFor();
  await tab.clock.fastForward(1000);
  expect(await latest.isVisible()).toBe(true);
  await tab.clock.resume();
  await slider.press("ArrowLeft");
  await tab.getByText("Replay unavailable", { exact: true }).waitFor();
  expect(requests.slice(2)).toEqual(["/replay/0", "/replay/1", "/replay/0", "/replay/0"]);
});

test("workerd keeps removed ink out of existing tabs and new downloads across restart", async () => {
  await using dir = await siteFolder();
  const key = crypto.randomUUID();
  const { room, origin } = await start(dir.path, key);
  await using browser = await chromium.launch();
  const ann = await browser.newPage();
  const ben = await browser.newPage();
  const author = await joinRoom(ann, origin);
  const reporter = await joinRoom(ben, origin);

  for (const [tab, y] of [
    [ann, 245],
    [ben, 305],
  ] as const) {
    await tab.mouse.move(120, y);
    await tab.mouse.down();
    await tab.mouse.move(195, y + 10);
    await tab.mouse.up();
    await tab.getByText("Saved", { exact: true }).waitFor({ timeout: 8000 });
  }

  await expect.poll(async () => (await picture(ann)).length).toBe(2);
  const marks = await picture(ann);
  const stroke = marks.find((mark) => mark.writer === author);
  const other = marks.find((mark) => mark.writer === reporter);

  if (!stroke?.ink.d || !other) {
    expect.fail();
  }

  const decision = crypto.randomUUID();
  const strokeKey = encodeURIComponent(stroke.id);
  const otherKey = encodeURIComponent(other.id);

  const remove = (operator: string, id: string) =>
    fetch(`${origin}/test/remove-ink`, {
      method: "POST",
      headers: { "X-Test-Operator": operator, "X-Canvas-Stroke": id, "X-Decision": decision },
    });

  expect((await remove("unknown", strokeKey)).status).toBe(403);
  expect((await remove(key, "bad")).status).toBe(409);
  expect((await remove(key, "%FF")).status).toBe(400);
  expect((await remove(key, strokeKey)).status).toBe(409);

  const reports = (operator: string) =>
    fetch(`${origin}/test/reports`, { method: "POST", headers: { "X-Test-Operator": operator } });

  expect((await reports("unknown")).status).toBe(403);
  await ben.locator('[data-tool="select"]').click();
  await ben.mouse.click(155, 250);
  await ben.locator("#menu").click();
  await ben.getByRole("button", { name: "Report selected stroke" }).click();
  await ben.getByText("Stroke reported.", { exact: true }).waitFor({ timeout: 8000 });
  const queue = await (await reports(key)).json();
  expect(queue).toMatchObject([
    { reporter, author, stroke: strokeKey, reportedAt: expect.any(Number), position: 2 },
  ]);
  expect((await remove(key, otherKey)).status).toBe(409);
  const [reported] = parse(array(object({ history: string() })), queue);
  const history = reported?.history ?? expect.fail();

  const replay = (position: number, expected = history) =>
    ben.request.get(`${origin}/replay/${position}`, {
      headers: { "Sec-Fetch-Site": "same-origin", "X-Canvas-History": expected },
    });

  expect((await replay(1, "wrong")).status()).toBe(409);
  expect((await replay(3)).status()).toBe(409);
  expect(await (await replay(0)).json()).toEqual({ history, position: 0, marks: [] });
  const watching = await browser.newPage();
  watching.setDefaultTimeout(8000);
  await joinRoom(watching, origin);
  await watching.locator("#menu").click();
  await watching.getByRole("button", { name: "Replay", exact: true }).click();
  await watching.getByText("Replay · 2", { exact: true }).waitFor();
  await watching.getByRole("slider", { name: "Replay position" }).press("ArrowLeft");
  await watching.getByText("Replay · 1", { exact: true }).waitFor();
  expect(await picture(watching)).toEqual([stroke]);
  const held = await holdReads(origin, key);
  const delayed = replay(2);

  try {
    await expect.poll(held.waiting).toBe(1);
    expect((await remove(key, strokeKey)).status).toBe(204);
  } finally {
    await held.release();
  }

  const filtered = await delayed;
  expect(filtered.status()).toBe(200);
  expect(await filtered.json()).toMatchObject({
    position: 2,
    marks: [{ id: other.id, writer: reporter }],
  });
  await expect.poll(() => picture(watching)).toEqual([]);
  await watching.getByRole("button", { name: "Return to live" }).click();
  await expect.poll(() => picture(watching)).toEqual([other]);

  for (const tab of [ann, ben]) {
    await expect.poll(() => picture(tab)).toEqual([other]);
  }

  await ann.getByText("Saved", { exact: true }).waitFor({ timeout: 8000 });
  expect(
    (
      await ann.request.post(`${origin}/undo/1`, {
        headers: { "X-Canvas-History": history, Origin: origin, "Sec-Fetch-Site": "same-origin" },
      })
    ).status(),
  ).toBe(410);

  await room.kill();
  await room.start();
  expect(await (await reports(key)).json()).toEqual(queue);
  const past = await replay(1);
  expect(past.headers()["cache-control"]).toBe("no-store");
  expect(await past.json()).toEqual({ history, position: 1, marks: [] });
  const later = await replay(2);
  expect(await later.json()).toMatchObject({
    history,
    position: 2,
    marks: [{ id: other.id, writer: reporter }],
  });
  expect(await later.text()).not.toContain(stroke.id);
  const fresh = await browser.newPage();
  const frames: Array<Buffer> = [];
  fresh.on("websocket", (socket) =>
    socket.on("framereceived", ({ payload }) => frames.push(Buffer.from(payload))),
  );
  await joinRoom(fresh, origin);
  await expect.poll(() => picture(fresh)).toEqual([other]);
  expect(Buffer.concat(frames).includes(stroke.id)).toBe(true);
  expect(Buffer.concat(frames).includes(stroke.ink.d)).toBe(false);
  expect((await remove(key, strokeKey)).status).toBe(204);

  const resolution = crypto.randomUUID();
  const reference = JSON.stringify([reporter, reported?.history, 2, strokeKey]);

  const closeReport = (operator: string, target: string) =>
    fetch(`${origin}/test/resolve`, {
      method: "POST",
      headers: { "X-Test-Operator": operator, "X-Report": target, "X-Decision": resolution },
    });

  expect((await closeReport("unknown", reference)).status).toBe(403);
  expect((await closeReport(key, reference.replace(strokeKey, otherKey))).status).toBe(409);
  expect((await closeReport(key, reference)).status).toBe(204);
  await room.kill();
  await room.start();
  expect((await closeReport(key, reference)).status).toBe(204);
  expect(await (await reports(key)).json()).toEqual([]);

  const audit = await fetch(`${origin}/test/audit`, {
    method: "POST",
    headers: { "X-Test-Operator": key },
  });

  expect(await audit.json()).toMatchObject([
    { decision, action: "remove-ink", actor: "owner", target: strokeKey },
    { decision: resolution, action: "resolve", actor: "owner", target: reference },
  ]);
});

test("workerd closes tabs before the room can confirm removal", async () => {
  await using dir = await siteFolder();
  const key = crypto.randomUUID();
  const { room, origin } = await start(dir.path, key);
  await using browser = await chromium.launch();
  const tab = await browser.newPage();
  const writer = (await joinRoom(tab, origin)) ?? expect.fail();
  const peer = await browser.newPage();
  await joinRoom(peer, origin);

  const remove = (interrupt: string) =>
    fetch(`${origin}/test/remove`, {
      method: "POST",
      headers: { "X-Test-Operator": key, "X-Writer": writer, "X-Interrupt": interrupt },
    });

  const pending = await remove("once");
  expect(pending.status).toBe(503);
  expect(await pending.json()).toEqual({ tag: "not_yet" });
  await tab.getByText("Access denied", { exact: true }).waitFor({ timeout: 8000 });
  expect(await tab.locator("#studio").isVisible()).toBe(false);
  await refused(tab.context(), origin);
  await peer.mouse.move(130, 260);
  await peer.mouse.down();
  await peer.mouse.move(175, 280);
  await peer.mouse.up();
  await peer.getByText("Saved", { exact: true }).waitFor({ timeout: 8000 });
  expect(await picture(peer)).toHaveLength(1);
  expect(await picture(tab)).toEqual([]);
  await room.kill();
  await room.start();
  await refused(tab.context(), origin);
  const stored = await (await remove("")).json();
  expect(stored).toMatchObject({ tag: "stored", position: 2 });
  expect(await (await remove("")).json()).toEqual(stored);
});

test("workerd removal closes both tabs and a retry after restart finds the original entry", async () => {
  await using dir = await siteFolder();
  const key = crypto.randomUUID();
  const { room, origin } = await start(dir.path, key);
  await using browser = await chromium.launch();
  await using profile = await browser.newContext();
  const first = await profile.newPage();
  const second = await profile.newPage();
  const peer = await browser.newPage();
  const writer = (await joinRoom(first, origin)) ?? expect.fail();
  expect(await joinRoom(second, origin)).toBe(writer);
  const other = await joinRoom(peer, origin);

  const remove = (operator: string) =>
    fetch(`${origin}/test/remove`, {
      method: "POST",
      headers: { "X-Test-Operator": operator, "X-Writer": writer },
    });

  expect((await remove("unknown")).status).toBe(403);
  const closed = await watchPresence(first);
  const answer = await remove(key);
  expect(answer.status).toBe(200);
  await closed();
  const stored = await answer.json();
  expect(stored).toMatchObject({ tag: "stored", position: 1 });
  await Promise.all(
    [first, second].map((tab) =>
      tab.getByText("Access denied", { exact: true }).waitFor({ timeout: 8000 }),
    ),
  );
  await refused(profile, origin);
  await peer.mouse.move(120, 245);
  await peer.mouse.down();
  await peer.mouse.move(185, 255);
  await peer.mouse.up();
  await peer.getByText("Saved", { exact: true }).waitFor();
  const saved = await picture(peer);
  expect(saved).toHaveLength(1);
  await room.kill();
  await room.start();
  await refused(profile, origin);
  expect(await (await remove(key)).json()).toEqual(stored);
  expect(await joinRoom(peer, origin)).toBe(other);
  expect(await picture(peer)).toEqual(saved);
});

async function profileFile(folder: string) {
  const disk = resolve(folder, "disk");

  const files = (await readdir(disk, { recursive: true })).filter((name) =>
    name.endsWith(".sqlite"),
  );

  const profiles = files.filter((file) => {
    using db = new DatabaseSync(resolve(disk, file), { readOnly: true });

    return db.prepare("SELECT 1 FROM sqlite_schema WHERE name='visitor'").get() !== undefined;
  });

  expect(profiles).toHaveLength(1);

  return resolve(disk, profiles[0] ?? expect.fail());
}

test("workerd upgrades an older profile and rotates it once without renewing it", async () => {
  await using dir = await siteFolder();
  const { room, origin } = await start(dir.path);
  const initial = await fetch(origin);
  const cookie = initial.headers.get("set-cookie")?.split(";")[0] ?? expect.fail();
  await room.kill();
  const path = await profileFile(room.folder);
  const expires = Date.now() + 3_600_000;

  const writer = (() => {
    using db = new DatabaseSync(path);
    db.exec("ALTER TABLE visitor DROP COLUMN version");

    return db.prepare("UPDATE visitor SET expires=? RETURNING writer").get(expires)?.["writer"];
  })();

  expect(writer).toBeDefined();
  await room.start();

  const rotate = () =>
    fetch(`${origin}/profile/rotate`, {
      method: "POST",
      headers: {
        cookie,
        Origin: origin,
        "Sec-Fetch-Site": "same-origin",
        "X-Canvas-Profile": "rotate",
      },
    });

  const replies = await Promise.all([rotate(), rotate()]);
  expect(replies.map((reply) => reply.status).sort((a, b) => a - b)).toEqual([204, 403]);
  expect(replies.find((reply) => reply.status === 403)?.headers.has("set-cookie")).toBe(false);
  const replacement = replies.find((reply) => reply.ok)?.headers.get("set-cookie") ?? expect.fail();
  const age = Number(/Max-Age=(\d+)/iu.exec(replacement)?.[1]);
  expect(age).toBeGreaterThan(3500);
  expect(age).toBeLessThanOrEqual(3600);
  await room.kill();
  using db = new DatabaseSync(path, { readOnly: true });
  expect(db.prepare("SELECT writer,expires,version FROM visitor").all()).toEqual([
    { writer, expires, version: 1 },
  ]);
});

test("workerd keeps a tab reconnecting while rotation is being saved", async () => {
  await using dir = await siteFolder();
  const operator = crypto.randomUUID();
  const { origin } = await start(dir.path, operator);
  await using browser = await chromium.launch();
  const tab = await browser.newPage();
  tab.setDefaultTimeout(8000);
  const writer = await joinRoom(tab, origin);
  await tab.getByText("Connected", { exact: true }).waitFor();

  const control = (action: string) =>
    fetch(`${origin}/test/${action}-rotation`, {
      method: "POST",
      headers: { "X-Test-Operator": operator },
    });

  expect((await control("hold")).status).toBe(204);
  const statuses: Array<number> = [];
  tab.on("response", (response) => {
    if (response.url() === `${origin}/profile/status`) {
      statuses.push(response.status());
    }
  });

  const rotated = tab.request.post(`${origin}/profile/rotate`, {
    headers: { "X-Canvas-Profile": "rotate", Origin: origin, "Sec-Fetch-Site": "same-origin" },
  });

  try {
    await expect.poll(() => statuses.slice(0, 2), { timeout: 8000 }).toEqual([503, 503]);
    const cookie = (await tab.context().cookies(origin))[0] ?? expect.fail();
    const previous = `${cookie.name}=${cookie.value}`;
    expect(await admission(new URL(origin), "/presence", previous, origin)).toBe(403);
    expect(await admission(new URL(origin), "/sanguine/canvas/drawing", previous, origin)).toBe(
      403,
    );
  } finally {
    await control("release");
    expect((await rotated).status()).toBe(204);
  }

  await tab.getByText("Connected", { exact: true }).waitFor();
  expect(await tab.locator("#save").getAttribute("data-writer")).toBe(writer);
});

test("workerd rotation reconnects both tabs as the same writer through restart", async () => {
  await using dir = await siteFolder();
  const { room, origin } = await start(dir.path);
  await using browser = await chromium.launch();
  await using profile = await browser.newContext();
  profile.setDefaultTimeout(8000);
  const first = await profile.newPage();
  const second = await profile.newPage();
  const writer = await joinRoom(first, origin);
  expect(await joinRoom(second, origin)).toBe(writer);

  for (const tab of [first, second]) {
    await tab.getByText("Connected", { exact: true }).waitFor();
  }

  const original = (await profile.cookies(origin))[0] ?? expect.fail();
  const path = `${origin}/profile/rotate`;
  const headers = { "X-Canvas-Profile": "rotate", Origin: origin, "Sec-Fetch-Site": "same-origin" };
  expect(
    (
      await profile.request.post(path, { headers: { ...headers, Origin: "https://example.org" } })
    ).status(),
  ).toBe(403);
  const checks = [first, second].map((tab) => tab.waitForResponse("**/profile/status"));
  const closed = await watchPresence(first);
  const result = await profile.request.post(path, { headers });
  expect(result.status()).toBe(204);
  expect(result.headers()["cache-control"]).toBe("no-store");
  await Promise.all(checks);
  await closed();
  const renewed = (await profile.cookies(origin))[0] ?? expect.fail();
  expect(renewed.value === original.value).toBe(false);
  expect(renewed.expires).toBeLessThanOrEqual(original.expires + 1);

  for (const tab of [first, second]) {
    await tab.getByText("Connected", { exact: true }).waitFor();
    expect(await tab.locator("#save").getAttribute("data-writer")).toBe(writer);
  }

  await room.kill();
  await room.start();
  const cookie = `${original.name}=${original.value}`;
  expect(await admission(new URL(origin), "/presence", cookie, origin)).toBe(403);
  expect((await fetch(path, { method: "POST", headers: { ...headers, cookie } })).status).toBe(403);
  expect(await admission(new URL(origin), "/sanguine/canvas/drawing", cookie, origin)).toBe(403);
  expect(await joinRoom(first, origin)).toBe(writer);
});

test("workerd expires two idle drawing sockets and refuses the old profile after restart", async () => {
  await using dir = await siteFolder();
  const { room, origin } = await start(dir.path, undefined, true);
  await using browser = await chromium.launch();
  await using profile = await browser.newContext();
  const first = await profile.newPage();
  const other = await profile.newPage();
  const writer = await joinRoom(first, origin);
  expect(await joinRoom(other, origin)).toBe(writer);
  const closed = await watchPresence(first);
  await Promise.all(
    [first, other].map((tab) =>
      tab.getByText("Access denied", { exact: true }).waitFor({ timeout: 8000 }),
    ),
  );
  await closed();
  await refused(profile, origin);
  await room.kill();
  await room.start();
  await refused(profile, origin);
  expect((await fetch(origin)).status).toBe(200);
});

test("two profiles keep their writers and their strokes through a workerd restart", async () => {
  await using dir = await siteFolder();
  const { room, origin: url, port } = await start(dir.path);

  for (const stale of ["invalid", "0".repeat(64)]) {
    const response = await fetch(url, { headers: { cookie: `sang665_${port}=${stale}` } });
    expect(response.status).toBe(403);
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(response.headers.get("cache-control")).toBe("no-store");
  }

  await using browser = await chromium.launch();
  await using profile = await browser.newContext();
  const ann = await profile.newPage();
  const ben = await browser.newPage();

  for (const tab of [ann, ben]) {
    tab.setDefaultTimeout(8000);
  }

  const first = (await joinRoom(ann, url)) ?? expect.fail();
  const [original] = await profile.cookies(url);

  if (!original) {
    expect.fail("Missing profile");
  }

  expect(
    await admission(
      new URL(url),
      "/presence",
      `${original.name}=${original.value}`,
      "https://example.org",
    ),
  ).toBe(403);
  expect((await profile.request.get(url)).headers()["set-cookie"]).toBeUndefined();
  const forwarded = await profile.request.get(url, { headers: { "X-Canvas-Visit": "document" } });
  expect(forwarded.headers()["set-cookie"]?.includes("Max-Age=2592000")).toBe(true);
  const renewed = await ann.reload();
  const header = await renewed?.headerValue("set-cookie");
  expect(header?.includes("Max-Age=2592000")).toBe(true);
  expect(header?.startsWith(`${original.name}=${original.value};`)).toBe(true);
  await ann.locator('#save[data-writer^="Visitor-"]').waitFor();
  expect(await profile.cookies(url)).toMatchObject([
    { name: `sang665_${port}`, httpOnly: true, sameSite: "Lax", path: "/" },
  ]);
  const second = (await joinRoom(ben, url)) ?? expect.fail();
  expect(first).not.toBe(second);
  const other = await ann.context().newPage();
  expect(await joinRoom(other, url)).toBe(first);
  await other.close();

  for (const [tab, reader, writer, y] of [
    [ann, ben, first, 245],
    [ben, ann, second, 305],
  ] as const) {
    let x = 110;
    const peer = reader.locator(`[data-peer="${writer}"]`);
    await expect
      .poll(
        async () => {
          await tab.mouse.move(x++, y);

          return peer.count();
        },
        { timeout: 8000 },
      )
      .toBe(1);
    await tab.mouse.move(120, y);
    await tab.mouse.down();
    await tab.mouse.move(195, y + 10);
    await peer.locator("polyline[data-preview]").waitFor();
    expect((await picture(reader)).some((mark) => mark.writer === writer)).toBe(false);
    await tab.mouse.up();
    await tab.getByText("Saved", { exact: true }).waitFor();
    await peer.locator("polyline[data-preview]").waitFor({ state: "detached" });
  }

  await expect
    .poll(async () => (await picture(ben)).map((mark) => mark.writer).sort())
    .toEqual([first, second].sort());
  const saved = await picture(ben);
  await expect.poll(() => picture(ann)).toEqual(saved);
  const checked = ann.waitForResponse("**/profile/status", { timeout: 8000 });
  await ann.route("**/profile/status", async (route) => {
    await route.fulfill({ status: 403, body: "Network unavailable" });
  });
  await room.kill();
  expect((await checked).status()).toBe(403);
  await ann.getByText("Offline", { exact: true }).waitFor({ timeout: 8000 });
  await ben.getByText("Offline", { exact: true }).waitFor();
  await room.start();
  await ann.getByText("Saved", { exact: true }).waitFor({ timeout: 8000 });
  await ben.getByText("Saved", { exact: true }).waitFor();
  expect(await picture(ann)).toEqual(saved);
  expect(await picture(ben)).toEqual(saved);
  expect(await joinRoom(ann, url)).toBe(first);
  expect(await joinRoom(ben, url)).toBe(second);
  expect(await picture(ann)).toEqual(saved);
  expect(await picture(ben)).toEqual(saved);
  const fresh = await browser.newPage();
  expect([first, second]).not.toContain(await joinRoom(fresh, url));
  expect(await picture(fresh)).toEqual(saved);
});
