import type { signPass } from "@sanguine.build/access";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { Env } from "../worker/config.ts";

import { openStorage } from "./memory-storage.ts";
import { accessKeys, assertionFor, settings } from "./host.ts";

const moments = vi.hoisted(() => ({
  reached: () => {},
  signed: () => {},
}));

const drawing = vi.hoisted((): { answer: "stored" | "not_yet" } => ({ answer: "stored" }));

vi.mock("@sanguine.build/cloudflare/checker", () => ({ Checker: class {} }));

vi.mock("@sanguine.build/cloudflare", () => ({
  cloudflareServer: () => ({
    Canvas: class {},
    reached: async () => {
      moments.reached();

      return { history: "history", position: 1 };
    },
    endAccess: async () => ({ tag: drawing.answer }),
  }),
}));

vi.mock("@sanguine.build/access", async (load) => {
  const real = await load<{ readonly signPass: typeof signPass }>();

  return {
    ...real,
    signPass: async (options: Parameters<typeof signPass>[0]) => {
      const pass = await real.signPass(options);
      moments.signed();

      return pass;
    },
  };
});

const origin = "https://canvas.example.com";
const start = Date.parse("2026-12-30T12:00:00Z");
const owner = "ann@example.org";
const quiet = { ...moments };

const setClock = (at: number) => () => {
  vi.setSystemTime(at);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: start });
});

afterEach(() => {
  Object.assign(moments, quiet);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function openWorker() {
  let areKeysAway = false;

  vi.stubGlobal("fetch", async () =>
    areKeysAway ? new Response(null, { status: 500 }) : Response.json({ keys: accessKeys }),
  );
  vi.resetModules();

  const { default: worker, Entrance } = await import("../worker/worker.ts");
  const { db, storage } = openStorage();
  const opened: Array<InstanceType<typeof Entrance>> = [];

  const objects = { getByName: () => ({ fetch: async () => new Response() }) };

  const env: Env = {
    ...{ ...settings(origin), CANVAS: objects, CHECKER: objects },
    ASSETS: { fetch: async () => new Response("the page") },
    ENTRANCE: {
      getByName: () => ({
        fetch: async (request) => (await opened[0]?.fetch(request)) ?? expect.fail("no Entrance"),
      }),
    },
  };

  opened.push(new Entrance({ storage }, env));

  async function ask(path: string, given: Given = {}) {
    const { signed, cookie = "", method = "GET", body } = given;

    const answer = await worker.fetch(
      new Request(origin + path, {
        method,
        headers: {
          cookie,
          origin,
          ...(given.first && { "Sanguine-Visit": "1" }),
          ...(signed && { "Cf-Access-Jwt-Assertion": signed }),
        },
        ...(body !== undefined && { body }),
      }),
      env,
    );

    return {
      status: answer.status,
      text: await answer.text(),
      cookie: answer.headers.get("set-cookie"),
    };
  }

  const cookie =
    (await ask("/profile/pass", { method: "POST", first: true })).cookie?.split(";")[0] ??
    expect.fail("no profile");

  return {
    ...{ ask, cookie },
    askForPass: () => ask("/profile/pass", { cookie, method: "POST" }),
    endProfile: (at: number) => db.prepare("UPDATE visitor SET expires = ?").run(at),
    loseKeys: () => {
      areKeysAway = true;
    },
  };
}

type Given = {
  readonly first?: boolean;
  readonly signed?: string;
  readonly cookie?: string;
  readonly method?: string;
  readonly body?: string;
};

test("a first pass that cannot be signed still keeps the visitor for the next try", async () => {
  const { ask } = await openWorker();
  moments.reached = () => {
    throw new Error("room unavailable");
  };

  vi.spyOn(console, "error").mockImplementation(() => {});
  const first = await ask("/profile/pass", { method: "POST", first: true });
  expect(first.status).toBe(503);
  const cookie = first.cookie?.split(";")[0] ?? expect.fail("no profile after failed signing");
  moments.reached = quiet.reached;
  const next = await ask("/profile/pass", { method: "POST", first: true, cookie });
  expect(next.status).toBe(200);
  expect(next.cookie?.split(";")[0]).toBe(cookie);
});

test("a profile gets a pass until it ends, and a visit keeps it", async () => {
  const { ask, cookie, askForPass, endProfile } = await openWorker();

  expect(await askForPass()).toMatchObject({ status: 200, cookie: null });
  endProfile(start + 1000);
  expect(await ask("/", { cookie })).toMatchObject({ status: 200 });
  expect(await ask("/profile/pass", { method: "POST", first: true, cookie })).toMatchObject({
    status: 200,
  });
  vi.setSystemTime(start + 1000);
  expect(await askForPass()).toMatchObject({ status: 200 });
  endProfile(start + 1000);
  expect(await askForPass()).toEqual({ status: 403, text: "", cookie: null });
});

test.each(["reached", "signed"] as const)(
  "a profile that ends when its pass is %s gives no pass",
  async (moment) => {
    const { askForPass, endProfile } = await openWorker();

    endProfile(start + 1000);
    moments[moment] = setClock(start + 1000);
    expect(await askForPass()).toEqual({ status: 403, text: "", cookie: null });
  },
);

test("the owner has to wait when the keys of Access do not load, and others notice nothing", async () => {
  const { ask, cookie, loseKeys } = await openWorker();

  vi.spyOn(console, "error").mockImplementation(() => {});
  loseKeys();
  expect(await ask("/owner", { signed: assertionFor(owner) })).toMatchObject({ status: 503 });
  expect(await ask("/", { cookie })).toMatchObject({ status: 200 });
});

test("the owner sees that the drawing has not stored a removal, and can try again", async () => {
  const { ask, cookie } = await openWorker();
  const signed = assertionFor(owner);
  const before = await ask("/owner", { signed });
  const writer = /remove=(?<name>[\w-]+)/u.exec(before.text)?.groups?.["name"] ?? "";
  const remove = () => ask("/owner/remove", { signed, method: "POST", body: `writer=${writer}` });

  drawing.answer = "not_yet";
  expect(await remove()).toMatchObject({ status: 303 });
  expect((await ask("/owner", { signed })).text).toContain("Try again");
  expect(await ask("/", { cookie })).toMatchObject({ status: 403, cookie: null });
  expect(await ask("/profile/pass", { method: "POST", first: true, cookie })).toMatchObject({
    status: 403,
    cookie: null,
  });

  drawing.answer = "stored";
  expect(await remove()).toMatchObject({ status: 303 });
  expect((await ask("/owner", { signed })).text).toContain("Let back in");
});
