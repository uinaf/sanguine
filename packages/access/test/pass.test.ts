import { expect, test } from "vite-plus/test";

import { permissions, readPass, signAgentPass, signPass } from "../src/access.ts";
import { ada, otherSecret, readByHand, secret, signByHand, start } from "./by-hand.ts";

const here = { secrets: [secret] as const, canvas: "plan", history: "h1", now: start };
const planner = { id: "planner", name: "Planner" };
const refused = (why: string) => ({ tag: "refused", why });

const adasPass = {
  ...{ secrets: [secret] as const, canvas: "plan", history: "h1", version: 7, now: start },
  person: { id: "ada", name: "Ada" },
};

const fromOpenssl =
  "eyJ0eXAiOiJzYW5ndWluZS1wYXNzK2p3dCIsImFsZyI6IkhTMjU2In0.eyJzdWIiOiJhZGEiLCJuYW1lIjoiQWRhIiwiY2FudmFzIjoicGxhbiIsImhpc3RvcnkiOiJoMSIsInNjb3BlIjoidmlldyBlZGl0IiwidmVyc2lvbiI6NywiaWF0IjoxNzk4MjAwMDAwLCJleHAiOjE3OTgyMDA2MDB9.glLHXvsq90Yxvy40mFSsl0ooWrjwqT5SnqQO3bhv05s";

test("a pass that openssl signed is read", async () => {
  expect(await readPass(fromOpenssl, here)).toEqual({
    tag: "pass",
    pass: {
      ...{ canvas: "plan", history: "h1", version: 7, endsAt: start + 600_000 },
      person: { id: "ada", name: "Ada" },
      can: new Set(["view", "edit"]),
    },
  });
});

test("a pass is a JWT that others can read", async () => {
  const signed = await signPass({ ...adasPass, can: ["edit", "view"] });

  expect(readByHand(signed)).toEqual({
    header: { alg: "HS256", typ: "sanguine-pass+jwt" },
    claims: ada,
  });
});

const { sub: _, ...nobody } = ada;
const { exp: __, ...endless } = ada;

test.each([
  ["another secret", signByHand(ada, undefined, otherSecret), "not_ours"],
  ["no signature", `${signByHand(ada).split(".").slice(0, 2).join(".")}.`, "not_ours"],
  ["alg none", signByHand(ada, { alg: "none", typ: "sanguine-pass+jwt" }), "not_ours"],
  ["alg HS512", signByHand(ada, { alg: "HS512", typ: "sanguine-pass+jwt" }), "not_ours"],
  ["claims of another pass", swapClaims({ ...ada, scope: "view admin" }), "not_ours"],
  ["no JWT", "hello", "not_ours"],
  ["nothing", "", "not_ours"],
  ["a JWT for something else", signByHand(ada, { alg: "HS256", typ: "JWT" }), "malformed"],
  ["a JWT without a type", signByHand(ada, { alg: "HS256" }), "malformed"],
  ["no person", signByHand(nobody), "malformed"],
  ["no end", signByHand(endless), "malformed"],
  ["an empty id", signByHand({ ...ada, sub: "" }), "malformed"],
  ["an id of 65 bytes", signByHand({ ...ada, sub: `${"é".repeat(32)}a` }), "malformed"],
  ["half of a surrogate pair", signByHand({ ...ada, sub: "\uD83D" }), "malformed"],
  ["an unknown permission", signByHand({ ...ada, scope: "view fly" }), "malformed"],
  ["no view", signByHand({ ...ada, scope: "edit" }), "malformed"],
  ["no permission", signByHand({ ...ada, scope: "" }), "malformed"],
  ["a version below 0", signByHand({ ...ada, version: -1 }), "malformed"],
  ["an agent without an id", signByHand({ ...ada, act: { name: "Planner" } }), "malformed"],
  [
    "an agent of an agent",
    signByHand({ ...ada, act: { sub: "planner", name: "P", act: { sub: "other", name: "O" } } }),
    "malformed",
  ],
  ["an end that has come", signByHand({ ...ada, exp: ada.iat }), "ended"],
  ["a beginning in 61 seconds", signByHand({ ...ada, iat: ada.iat + 61 }), "from_the_future"],
  ["a life of an hour and a second", signByHand({ ...ada, exp: ada.iat + 3601 }), "lives_too_long"],
  ["another canvas", signByHand({ ...ada, canvas: "plan2" }), "other_canvas"],
  ["the history before a restore", signByHand({ ...ada, history: "h0" }), "other_history"],
  ["4,097 characters", "a".repeat(4097), "too_long"],
])("a pass with %s is refused", async (_name, signed, why) => {
  expect(await readPass(signed, here)).toEqual(refused(why));
});

test.each(["{}", '{"pass":null}', '{"pass":7}', '{"pass":{}}', '{"pass":["a"]}'])(
  "what is no text is refused: %s",
  async (body) => {
    expect(await readPass(JSON.parse(body).pass, here)).toEqual(refused("not_ours"));
  },
);

function swapClaims(claims: typeof ada): string {
  const [header, , mac] = signByHand(ada).split(".");
  const [, other] = signByHand(claims).split(".");

  return [header, other, mac].join(".");
}

test.each([
  ["an id of 64 bytes", { ...ada, sub: "é".repeat(32) }],
  ["a beginning in 60 seconds", { ...ada, iat: ada.iat + 60 }],
  ["a life of an hour", { ...ada, exp: ada.iat + 3600 }],
])("a pass with %s is taken", async (_name, claims) => {
  expect(await readPass(signByHand(claims), here)).toMatchObject({ tag: "pass" });
});

test("a pass ends at its last millisecond", async () => {
  const signed = signByHand(ada);

  expect(await readPass(signed, { ...here, now: start + 599_999 })).toMatchObject({ tag: "pass" });
  expect(await readPass(signed, { ...here, now: start + 600_000 })).toEqual(refused("ended"));
});

test("a team can change its secret while old passes still count", async () => {
  const both = { ...here, secrets: [otherSecret, secret] as const };
  const old = signByHand(ada);
  const fresh = await signPass({ ...adasPass, secrets: both.secrets, can: ["view"] });

  expect(await readPass(old, both)).toMatchObject({ tag: "pass" });
  expect(await readPass(fresh, both)).toMatchObject({ tag: "pass" });
  expect(() => readByHand(fresh, otherSecret)).not.toThrow();
  expect(await readPass(old, { ...here, secrets: [otherSecret] })).toEqual(refused("not_ours"));
});

test("a secret under 32 bytes is refused, also when it only reads", async () => {
  const short = "x".repeat(31);

  await expect(signPass({ ...adasPass, secrets: [short], can: ["view"] })).rejects.toThrow(
    "31 bytes",
  );
  await expect(readPass(signByHand(ada), { ...here, secrets: [secret, short] })).rejects.toThrow(
    "31 bytes",
  );
});

test.each([
  ["no view", { can: ["edit"] as const }, '"view"'],
  ["an id that is too long", { person: { id: "a".repeat(65), name: "Ada" } }, '"sub"'],
  ["a life of more than an hour", { lastsSeconds: 3601 }, "3600"],
  ["a life of no time", { lastsSeconds: 0 }, "not 0"],
  ["a version that is no position", { version: 0.5 }, '"version"'],
  [
    "a text that no server would take",
    { canvas: "\u0001".repeat(512), history: "\u0001".repeat(512) },
    "4096",
  ],
])("nobody can sign a pass with %s", async (_name, wrong, words) => {
  await expect(signPass({ ...adasPass, can: ["view"], ...wrong })).rejects.toThrow(words);
});

type Wanted = ReadonlyArray<(typeof permissions)[number]>;

async function rightsOf(agent: Wanted | undefined, person: Wanted): Promise<Wanted> {
  const signed = await signAgentPass({
    ...{ secrets: [secret] as const, agent: planner, now: start },
    from: signByHand({ ...ada, scope: person.join(" ") }),
    ...(agent === undefined ? null : { can: agent }),
  });

  const read = await readPass(signed, here);

  return read.tag === "pass" ? [...read.pass.can] : [];
}

test("an agent never has more than its person", async () => {
  const few: Wanted = ["view", "suggest"];

  expect(await rightsOf(["view", "edit", "admin"], ["view", "comment"])).toEqual(["view"]);
  expect(await rightsOf(permissions, few)).toEqual(few);
  expect(await rightsOf(undefined, few)).toEqual(few);
});

test("an agent with edit suggests for a person who can only suggest", async () => {
  expect(await rightsOf(["view", "edit"], ["view", "suggest"])).toEqual(["view", "suggest"]);
});

test("an agent of somebody who edits can be one that only suggests", async () => {
  expect(await rightsOf(["view", "suggest"], ["view", "edit"])).toEqual(["view", "suggest"]);
  await expect(rightsOf(["edit"], ["view", "edit"])).rejects.toThrow('"view"');
});

test("a typing error in the permissions of an agent is not dropped in silence", async () => {
  const can = JSON.parse('["view", "fly"]');

  await expect(rightsOf(can, ["view", "edit"])).rejects.toThrow("must be one of");
});

test("a pass of an agent names both, and ends with the pass of its person", async () => {
  const later = start + 400_000;

  const signed = await signAgentPass({
    ...{
      secrets: [secret] as const,
      from: signByHand(ada),
      agent: planner,
      now: later,
      lastsSeconds: 3600,
    },
  });

  expect(readByHand(signed).claims).toEqual({
    ...{ ...ada, scope: "view suggest edit" },
    iat: later / 1000,
    act: { sub: "planner", name: "Planner" },
  });
  expect(await readPass(signed, { ...here, now: later })).toMatchObject({
    pass: { agent: planner, person: { id: "ada" }, version: 7 },
  });
});

test.each([
  ["has ended", signByHand({ ...ada, exp: ada.iat }), "ended"],
  ["somebody else signed", signByHand(ada, undefined, otherSecret), "not_ours"],
  ["belongs to an agent", signByHand({ ...ada, act: { sub: "other", name: "Other" } }), '"Other"'],
])("an agent gets no pass from one that %s", async (_name, from, words) => {
  await expect(
    signAgentPass({ secrets: [secret], from, agent: planner, now: start }),
  ).rejects.toThrow(words);
});
