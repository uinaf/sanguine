import { DatabaseSync } from "node:sqlite";

import type { signPass } from "@sanguine.build/access";
import { instance, null_, number, parse, pipe, record, string, transform, union } from "valibot";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import type { Env } from "../worker/config.ts";

import { accessKeys, assertionFor, settings } from "./restricted-host.ts";

const moments = vi.hoisted(() => ({
  keys: () => {},
  asset: () => {},
  arrives: () => {},
  reached: () => {},
  signed: () => {},
  returns: () => {},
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
const end = start + 60_000;
const ann = "ann@example.org";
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

const Blob = pipe(
  instance(Uint8Array),
  transform((bytes) => new Uint8Array(bytes).buffer),
);

const Row = record(string(), union([string(), number(), null_(), Blob]));

async function getAsset() {
  moments.asset();

  return new Response("the page");
}

async function openWorker() {
  let keyCalls = 0;
  let areKeysAway = false;

  vi.stubGlobal("fetch", async () => {
    keyCalls += 1;
    moments.keys();

    return areKeysAway ? new Response(null, { status: 500 }) : Response.json({ keys: accessKeys });
  });
  vi.resetModules();

  const { default: worker, Entrance } = await import("../worker/worker.ts");
  const db = new DatabaseSync(":memory:");
  const opened: Array<InstanceType<typeof Entrance>> = [];

  const objects = { getByName: () => ({ fetch: async () => new Response() }) };

  const env: Env = {
    ...{ ...settings(origin), CANVAS: objects, CHECKER: objects, ASSETS: { fetch: getAsset } },
    ENTRANCE: {
      getByName: () => ({
        fetch: async (request) => {
          moments.arrives();
          const answer = await opened[0]?.fetch(request);
          moments.returns();

          return answer ?? expect.fail("no Entrance");
        },
      }),
    },
  };

  const storage = {
    sql: {
      databaseSize: 0,
      exec: (query: string, ...values: Array<string | number | Uint8Array>) =>
        db
          .prepare(query)
          .all(...values)
          .map((row) => parse(Row, row)),
    },
    sync: async () => {},
  };

  opened.push(new Entrance({ storage }, env));

  async function ask(path: string, signed: string, cookie = "", method = "GET", body?: string) {
    const headers = { "Cf-Access-Jwt-Assertion": signed, cookie, origin };

    const answer = await worker.fetch(
      new Request(origin + path, { method, headers, ...(body !== undefined && { body }) }),
      env,
    );

    return {
      status: answer.status,
      text: await answer.text(),
      cache: answer.headers.get("cache-control"),
      cookie: answer.headers.get("set-cookie"),
    };
  }

  const signed = assertionFor(ann, { exp: end / 1000 });
  const first = await ask("/", signed);
  const cookie = first.cookie?.split(";")[0] ?? expect.fail("no profile");

  return {
    ...{ ask, signed, cookie },
    askForPass: (given = signed) => ask("/profile/pass", given, cookie, "POST"),
    profiles: () => db.prepare("SELECT writer, expires FROM profile").all(),
    endProfile: (at: number) => db.prepare("UPDATE profile SET expires = ?").run(at),
    keyCalls: () => keyCalls,
    loseKeys: () => {
      areKeysAway = true;
    },
  };
}

const ended = { status: 401, text: "", cache: "no-store", cookie: null };
const refused = { ...ended, status: 403 };

test("a live sign-in with its own profile gets a pass", async () => {
  const { askForPass } = await openWorker();

  expect(await askForPass()).toMatchObject({ status: 200, cookie: null });
});

test.each(["arrives", "reached", "signed", "returns"] as const)(
  "a sign-in that ends when the request %s gives 401 and no pass",
  async (moment) => {
    const { askForPass, profiles } = await openWorker();
    const before = profiles();
    moments[moment] = setClock(end);

    expect(await askForPass()).toEqual(ended);
    expect(profiles(), "nothing is renewed").toEqual(before);
  },
);

test.each([
  { path: "/profile/pass", method: "POST", wanted: ended },
  { path: "/", method: "GET", wanted: refused },
  { path: "/page.js", method: "GET", wanted: refused },
])("a sign-in that ends while the keys load: $path", async ({ path, method, wanted }) => {
  const { ask, cookie, profiles } = await openWorker();
  const before = profiles();
  const later = start + 400_000;
  vi.setSystemTime(later - 10_000);
  moments.keys = setClock(later);

  expect(await ask(path, assertionFor(ann, { exp: later / 1000 }), cookie, method)).toEqual(wanted);
  expect(profiles()).toEqual(before);
});

test.each([
  { name: "behind", entrance: start - 3_600_000 },
  { name: "ahead", entrance: end + 3_600_000 },
])("an ended sign-in gets no pass when the Entrance has a clock $name", async ({ entrance }) => {
  const { askForPass, profiles } = await openWorker();
  const before = profiles();
  moments.arrives = setClock(entrance);
  moments.returns = setClock(end);
  vi.setSystemTime(end);

  expect(await askForPass()).toEqual(ended);
  expect(profiles()).toEqual(before);
});

test("an Entrance with a late clock cannot sign for a sign-in that the Worker saw end", async () => {
  const { askForPass } = await openWorker();
  const signs = vi.fn();
  moments.arrives = setClock(start);
  moments.signed = signs;
  vi.setSystemTime(end);

  expect(await askForPass()).toEqual(ended);
  expect(signs).not.toHaveBeenCalled();
});

test("without a live profile an ended sign-in gives 403", async () => {
  const { ask, askForPass, endProfile, signed } = await openWorker();
  endProfile(end);
  vi.setSystemTime(end);

  expect(await askForPass()).toEqual(refused);
  expect(await ask("/profile/pass", signed, "", "POST")).toEqual(refused);
});

test("a profile that ends while its pass is signed gives 403", async () => {
  const { askForPass, endProfile } = await openWorker();
  endProfile(start + 1000);
  moments.signed = setClock(start + 1000);

  expect(await askForPass()).toEqual(refused);
});

test.each(["asset", "arrives"] as const)(
  "a visit whose sign-in ends at %s renews no profile",
  async (moment) => {
    const { ask, signed, cookie, profiles } = await openWorker();
    const before = profiles();
    vi.setSystemTime(start + 30_000);
    moments[moment] = setClock(end);

    expect(await ask("/", signed, cookie)).toMatchObject({ status: 403, cookie: null });
    expect(await ask("/", signed)).toMatchObject({ status: 403, cookie: null });
    expect(profiles()).toEqual(before);
  },
);

test("an Entrance with a late clock renews no profile that the Worker saw end", async () => {
  const { ask, signed, cookie, profiles } = await openWorker();
  const before = profiles();
  vi.setSystemTime(start + 30_000);
  moments.asset = setClock(end);
  moments.arrives = setClock(start + 30_000);

  expect(await ask("/", signed, cookie)).toEqual(refused);
  expect(profiles()).toEqual(before);
});

test("only a call for a pass makes the Worker load keys for an ended sign-in", async () => {
  const { ask, askForPass, cookie, keyCalls, loseKeys } = await openWorker();
  const later = start + 400_000;
  const signed = assertionFor(ann, { exp: later / 1000 });
  const before = keyCalls();
  vi.setSystemTime(later);

  expect(await ask("/", signed, cookie)).toEqual(refused);
  expect(await ask("/profile/pass", signed, cookie)).toEqual(refused);
  expect(keyCalls()).toBe(before);
  vi.spyOn(console, "error").mockImplementation(() => {});
  loseKeys();
  expect(await askForPass(signed), "nobody knows who signed it").toMatchObject({ status: 503 });
});

test("the owner sees that the drawing has not stored a removal, and can try again", async () => {
  const { ask, signed } = await openWorker();
  const other = assertionFor("ben@example.org");

  await ask("/", other);

  const before = await ask("/owner", signed);
  const writer = /remove=(?<name>[\w-]+)/u.exec(before.text)?.groups?.["name"] ?? "";
  const remove = () => ask("/owner/remove", signed, "", "POST", `writer=${writer}`);

  drawing.answer = "not_yet";
  expect(await remove()).toMatchObject({ status: 303 });
  expect((await ask("/owner", signed)).text).toContain("Try again");
  expect(await ask("/", other)).toMatchObject({ status: 403, cookie: null });

  drawing.answer = "stored";
  expect(await remove()).toMatchObject({ status: 303 });
  expect((await ask("/owner", signed)).text).toContain("Let back in");
});
