import { Buffer } from "node:buffer";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";

import {
  type Change,
  decodeServerMessage,
  type Edit,
  encodeClientMessage,
  encodeEditContent,
  type ServerMessageKind,
} from "@sanguine.build/proto/v1";
import type { Browser, Page } from "playwright";
import { instance, is, number, object, parse, string } from "valibot";
import { expect, onTestFinished, test } from "vite-plus/test";
import { WebSocket as NodeWebSocket } from "ws";

import { readByHand } from "../../../packages/access/test/by-hand.ts";
import { launchBrowser } from "../../../tools/launch.ts";
import { assertionFor, firstPass, openHost, upgrade, visit } from "./host.ts";
import type { HostPage } from "./host-page.ts";

declare const hostPage: HostPage;

const ann = "ann@example.org";

async function launch(): Promise<Browser> {
  const browser = await launchBrowser();

  onTestFinished(() => browser.close());

  return browser;
}

const draw = (page: Page): Promise<string> =>
  page.evaluate(async () => {
    hostPage.canvas = await hostPage.open();

    return hostPage.canvas.you() ?? "";
  });

const marks = (page: Page) => page.evaluate(() => hostPage.canvas?.marks().toSorted());

const save = (page: Page, ink: string) => page.evaluate((text) => hostPage.canvas?.save(text), ink);

const state = (page: Page) => page.evaluate(() => hostPage.canvas?.state());

const sees = (page: Page, wanted: ReadonlyArray<string>) =>
  expect.poll(() => marks(page), { timeout: 20_000 }).toEqual(wanted);

const cookieOf = async (page: Page): Promise<string> => {
  const all = await page.context().cookies();

  return all.map(({ name, value }) => `${name}=${value}`).join("; ");
};

async function checkStaysOut(host: Awaited<ReturnType<typeof openHost>>, cookie: string) {
  expect(await host.ask("/", { cookie })).toMatchObject({
    status: 403,
    text: expect.stringContaining("owner has removed"),
  });
  expect(
    await host.ask("/profile/pass", {
      method: "POST",
      cookie,
      headers: { Origin: host.origin },
    }),
  ).toMatchObject({ status: 403 });
  expect(
    (
      await host.ask("/agents/add", {
        method: "POST",
        cookie,
        body: JSON.stringify({ x: 0, y: 0, width: 100, height: 100 }),
        headers: { Origin: host.origin, "Content-Type": "application/json" },
      })
    ).status,
  ).toBe(403);

  for (const path of ["/presence", "/sanguine/canvas/drawing"]) {
    expect(
      (
        await host.ask(path, {
          cookie,
          headers: upgrade(host.origin),
        })
      ).status,
    ).toBe(403);
  }
}

async function knockDirect(
  host: Awaited<ReturnType<typeof openHost>>,
  pass: string,
): Promise<ReadonlyArray<ServerMessageKind["case"]>> {
  const { claims } = readByHand(pass);
  const { history, position } = parse(object({ history: string(), position: number() }), claims);

  const socket = new NodeWebSocket(`${host.origin.replace(/^https/u, "wss")}/test/direct`, {
    ca: host.ca,
    headers: { Origin: host.origin },
  });

  const heard: Array<ServerMessageKind> = [];
  const closed = Promise.withResolvers<void>();

  const hello = encodeClientMessage({
    oldestOpenEdit: 1,
    kind: {
      case: "hello",
      value: {
        protocol: 7,
        clientId: "",
        historyId: "",
        position: 0,
        pass,
        page: randomBytes(16),
      },
    },
  });

  socket.on("message", (data) => {
    const bytes = Array.isArray(data)
      ? new Uint8Array(Buffer.concat(data))
      : is(instance(ArrayBuffer), data)
        ? new Uint8Array(data)
        : new Uint8Array(data);

    const read = decodeServerMessage(bytes);

    if (!read.ok) {
      return;
    }

    const kind = read.value.kind;

    heard.push(kind);

    if (kind.case === "welcome") {
      const clientId = kind.value.clientId;

      const changes: ReadonlyArray<Change> = [
        {
          seenUpTo: 0,
          kind: {
            case: "create",
            value: {
              objectId: "after-direct",
              type: "stroke",
              fields: [
                {
                  name: "ink",
                  value: { kind: { case: "text", value: "after direct" } },
                },
              ],
              place: { parentId: "", order: Uint8Array.of(128) },
              point: { x: 0, y: 0 },
            },
          },
        },
      ];

      const base: Edit = {
        clientId,
        number: 1,
        digest: new Uint8Array(32),
        changes,
        run: 0,
        countsIn: "",
        madeIn: history,
        madeAt: position,
        random: new Uint8Array(randomBytes(16)),
      };

      const content = encodeEditContent(base);

      if (!content.ok) {
        throw new Error(`the test made a wrong edit: ${content.refusal.field}`);
      }

      const digest = new Uint8Array(createHash("sha256").update(content.bytes).digest());

      const edit = encodeClientMessage({
        oldestOpenEdit: 1,
        kind: { case: "edit", value: { ...base, digest } },
      });

      if (edit.ok) {
        socket.send(edit.bytes);
      }
    }
  });
  socket.on("close", () => closed.resolve());
  socket.on("error", () => {});
  await once(socket, "open");
  socket.send(hello.ok ? hello.bytes : expect.fail("the schema refuses the hello"));
  await Promise.race([
    closed.promise,
    new Promise((resolve) => {
      setTimeout(resolve, 1500);
    }),
  ]);
  socket.close();

  return heard.map(({ case: name }) => name);
}

test("the owner removes a person and nobody else, for good, and can let them back in", async () => {
  const host = await openHost();
  const browser = await launch();
  const owner = await visit(browser, host.origin, assertionFor(ann));
  const first = await visit(browser, host.origin);
  const second = await visit(browser, host.origin);

  await draw(owner);
  const name = await draw(first);

  await draw(second);
  expect(await save(first, "before")).toBe("saved");
  await sees(owner, ["before"]);
  await sees(second, ["before"]);

  const people = await owner.context().newPage();

  await people.goto(`${host.origin}/owner`);
  await people.getByRole("listitem").filter({ hasText: name }).getByText("Remove…").click();
  await people.getByRole("button", { name: "Remove this person" }).click();
  await people.getByText("Removed.").waitFor();

  expect(await save(owner, "secret")).toBe("saved");

  await sees(second, ["before", "secret"]);
  await expect.poll(() => state(first)).toMatchObject({ state: "saved", why: "no_access" });
  expect(await marks(first)).toEqual(["before"]);

  await first.evaluate(() => void hostPage.canvas?.save("after"));
  await expect.poll(() => state(first)).toMatchObject({ state: "on_this_device", waiting: 1 });

  const all = await first.context().cookies();
  const cookie = all.map((each) => `${each.name}=${each.value}`).join("; ");

  await host.kill();
  await host.start();

  expect(await host.ask("/", { cookie })).toMatchObject({
    status: 403,
    text: expect.stringContaining("owner has removed"),
  });

  for (const path of ["/presence", "/sanguine/canvas/drawing"]) {
    expect((await host.ask(path, { cookie, headers: upgrade(host.origin) })).status).toBe(403);
  }

  await owner.reload();
  await draw(owner);
  await sees(owner, ["before", "secret"]);
  await people.reload();
  await people.getByRole("button", { name: "Let back in" }).click();
  await people.getByRole("listitem").filter({ hasText: name }).getByText("Remove…").waitFor();
  await first.reload();
  expect(await draw(first)).toBe(name);
  await sees(owner, ["after", "before", "secret"]);
  await sees(first, ["after", "before", "secret"]);
}, 60_000);

test("a removed person stays out on every path", async () => {
  const host = await openHost();
  const browser = await launch();
  const owner = await visit(browser, host.origin, assertionFor(ann));
  const other = await visit(browser, host.origin);
  const name = await draw(other);
  const cookie = await cookieOf(other);
  const people = await owner.context().newPage();

  await people.goto(`${host.origin}/owner?remove=${name}`);
  await people.getByRole("button", { name: "Remove this person" }).click();
  await people.getByText("Removed.").waitFor();

  await checkStaysOut(host, cookie);
  expect((await other.reload())?.status()).toBe(403);
}, 60_000);

test("a removed person stays out before the drawing stores it", async () => {
  const host = await openHost(undefined, undefined, "unsettled-worker.ts");
  const browser = await launch();
  const owner = await visit(browser, host.origin, assertionFor(ann));
  const other = await visit(browser, host.origin);
  const name = await draw(other);
  const cookie = await cookieOf(other);
  const people = await owner.context().newPage();

  await people.goto(`${host.origin}/owner?remove=${name}`);
  await people.getByRole("button", { name: "Remove this person" }).click();
  await people.getByText("Try again").waitFor();

  await checkStaysOut(host, cookie);
  expect((await other.reload())?.status()).toBe(403);
}, 60_000);

test("a pass from before removal reaches no canvas and stores no edit", async () => {
  const host = await openHost(undefined, undefined, "direct-worker.ts");
  const browser = await launch();
  const owner = await visit(browser, host.origin, assertionFor(ann));
  const other = await visit(browser, host.origin);

  await draw(owner);
  const name = await draw(other);

  expect(await save(other, "before")).toBe("saved");
  await sees(owner, ["before"]);

  const oldPass = await other.evaluate(() => hostPage.getPass());

  if (oldPass === null || oldPass === undefined) {
    return expect.fail("no pass");
  }

  const people = await owner.context().newPage();

  await people.goto(`${host.origin}/owner?remove=${name}`);
  await people.getByRole("button", { name: "Remove this person" }).click();
  await people.getByText("Removed.").waitFor();

  expect(await knockDirect(host, oldPass)).toEqual(["reconnect"]);

  await owner.reload();
  await draw(owner);
  expect(await save(owner, "secret")).toBe("saved");
  await owner.reload();
  await draw(owner);
  await sees(owner, ["before", "secret"]);
}, 60_000);

test("a drawing that does not answer keeps nobody connected, and the owner hears it", async () => {
  const { origin } = await openHost(undefined, undefined, "stuck-worker.ts");
  const browser = await launch();
  const owner = await visit(browser, origin, assertionFor(ann));
  const other = await visit(browser, origin);
  const name = await draw(other);

  const opened = await other.evaluateHandle(async () => {
    const socket = new WebSocket("/presence");

    const closed = new Promise<number>((resolve) => {
      socket.addEventListener("close", () => {
        resolve(Date.now());
      });
    });

    await new Promise((resolve) => {
      socket.addEventListener("open", resolve);
    });

    return { closed };
  });

  await owner.goto(`${origin}/owner?remove=${name}`);

  const began = Date.now();

  await owner.getByRole("button", { name: "Remove this person" }).click();
  await owner.getByText("Try again").waitFor();

  const closed = await opened.evaluate((cursor) => cursor.closed);

  expect(closed - began, "the cursor does not wait for the drawing").toBeLessThan(5000);
  await expect.poll(() => state(other)).toMatchObject({ why: "offline" });
}, 30_000);

test("only the owner has the page, and only the own origin can use it", async () => {
  const { origin, ask } = await openHost();
  const signed = assertionFor(ann);
  const now = Math.floor(Date.now() / 1000);

  await ask("/");
  await ask("/");
  expect((await ask("/owner", { signed })).text).not.toContain("Visitor-");
  const visitPage = firstPass(origin);
  await ask("/profile/pass", visitPage);
  await ask("/profile/pass", visitPage);

  const { text, headers } = await ask("/owner", { signed });

  expect(headers["x-robots-tag"]).toBe("noindex, nofollow");

  const names = text.match(/Visitor-[a-f0-9]{8}/gu) ?? [];

  expect(new Set(names).size).toBe(2);

  const action = { method: "POST", headers: { Origin: origin } };

  const refused = {
    nothing: undefined,
    garbage: "a.b.c",
    "another key": assertionFor(ann, {}, true),
    "another person": assertionFor("ben@example.org"),
    "another application": assertionFor(ann, { aud: ["other"] }),
    "another team": assertionFor(ann, { iss: "https://other.cloudflareaccess.com" }),
    "a token that ended": assertionFor(ann, { exp: now - 1 }),
    "a token of the future": assertionFor(ann, { iat: now + 600, nbf: now + 600 }),
    "a token without an end": assertionFor(ann, { exp: undefined }),
    "a service token": assertionFor(ann, { sub: "" }),
    "an organization token": assertionFor(ann, { type: "org" }),
  };

  for (const [name, given] of Object.entries(refused)) {
    const asked = given === undefined ? {} : { signed: given };

    for (const answer of [
      await ask("/owner", asked),
      await ask("/owner/marks", asked),
      await ask("/owner/remove", { ...action, ...asked }),
    ]) {
      expect({ name, status: answer.status, text: answer.text }).toEqual({
        ...{ name, status: 404, text: "" },
      });
    }
  }

  expect((await ask("/owner/remove", { method: "POST", signed })).status).toBe(403);
  expect((await ask("/owner/remove", { signed })).status).toBe(405);
  expect((await ask("/owner/remove", { ...action, signed })).status).toBe(404);
});

test.each(["OWNER", "ACCESS_ISSUER", "ACCESS_AUDIENCE"])(
  "without %s, nobody has the page of the owner and everybody can draw",
  async (name) => {
    const { ask } = await openHost(name);

    expect((await ask("/owner", { signed: assertionFor(ann) })).status).toBe(404);
    expect((await ask("/")).status).toBe(200);
  },
);
