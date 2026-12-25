import { createServer, type RequestListener } from "node:http";
import { inspect } from "node:util";

import { number, object, parse } from "valibot";
import { expect, onTestFinished, test } from "vite-plus/test";

import { readPass, signPass } from "../src/access.ts";
import { pathOf, readQuestion } from "../src/inside.ts";
import { askPosition } from "../src/question.ts";
import { ada, otherSecret, readByHand, secret, signByHand, start } from "./by-hand.ts";

const secrets = [secret] as const;
const canvas = "a plan/2";
const person = { id: "ada", name: "Ada" };
const header = { alg: "HS256", typ: "sanguine-app+jwt" };
const asked = { canvas, ask: "position", iat: start / 1000, exp: start / 1000 + 60 };

async function serve(listener: RequestListener): Promise<string> {
  const server = createServer(listener);
  const { promise, resolve } = Promise.withResolvers<void>();

  server.listen(0, "127.0.0.1", resolve);
  await promise;
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });

  return `http://127.0.0.1:${parse(object({ port: number() }), server.address()).port}`;
}

test.each(["", "/", "/behind/a/path", "/behind/a/path/?a=1#b"])(
  "a backend asks the server at %j and gets a pass",
  async (at) => {
    const heard: Array<string | undefined> = [];
    const questions: Array<Promise<{ tag: string }>> = [];

    const address = await serve(({ method, url, headers }, response) => {
      heard.push(method, url);
      questions.push(
        readQuestion(headers.authorization?.replace("Bearer ", "") ?? "", { secrets, canvas }),
      );
      response.end(JSON.stringify({ history: "h1", position: 9 }));
    });

    const signed = await signPass({
      ...{ secrets, canvas, person, url: `${address}${at}` },
      can: ["view"],
    });

    expect(await readPass(signed, { secrets, canvas, history: "h1" })).toMatchObject({
      pass: { person, position: 9 },
    });
    expect(heard).toEqual([
      "POST",
      `${at.startsWith("/behind") ? "/behind/a/path" : ""}/sanguine/canvas/a%20plan%2F2/position`,
    ]);
    expect(await Promise.all(questions)).toEqual([{ tag: "question" }]);
  },
);

test.each<[string, string, RequestListener]>([
  ["refuses", "403", (_, response) => response.writeHead(403).end()],
  [
    "answers something else",
    "no history and position",
    (_, response) => response.end('{"history":"","position":1}'),
  ],
  ["answers with no JSON", "no history and position", (_, response) => response.end("hello")],
  ["breaks off", "fetch failed", ({ socket }) => socket.destroy()],
  [
    "never stops talking",
    "more than 4096 bytes",
    (_, response) => {
      const talk = setInterval(() => response.write(" ".repeat(1000)), 1);

      response.once("close", () => {
        clearInterval(talk);
      });
    },
  ],
])("a server that %s gives no pass", async (_name, why, listener) => {
  const url = await serve(listener);

  await expect(signPass({ secrets, canvas, person, url, can: ["view"] })).rejects.toMatchObject({
    ...{ name: "CannotSign", message: expect.stringContaining('"a plan/2"') },
    cause: { message: expect.stringContaining(why) },
  });
});

test("the longest history still fits into the answer", async () => {
  const history = "\u0001".repeat(512);

  const url = await serve((_, response) => {
    response.end(JSON.stringify({ history, position: Number.MAX_SAFE_INTEGER }));
  });

  await expect(askPosition({ secrets, canvas, url })).resolves.toMatchObject({ history });
});

test("what the server said is not in the error", async () => {
  const url = await serve(({ headers }, response) => {
    response.end(JSON.stringify(headers));
  });

  const error: unknown = await askPosition({ secrets, canvas, url }).catch(
    (reason: unknown) => reason,
  );

  expect(inspect(error, { depth: 10 })).toContain("no history and position");
  expect(inspect(error, { depth: 10 })).not.toContain("Bearer");
});

test("the time of a pass begins after the answer", async () => {
  const answered = { at: 0 };

  const url = await serve((_, response) => {
    setTimeout(() => {
      answered.at = Date.now();
      response.end(JSON.stringify({ history: "h1", position: 9 }));
    }, 1000);
  });

  const signed = await signPass({
    ...{ secrets, canvas, person, url },
    ...{ can: ["view"], lastsSeconds: 1 },
  });

  expect(readByHand(signed).claims["iat"]).toBeGreaterThanOrEqual(Math.floor(answered.at / 1000));
});

test.each([
  ["a canvas with the name .", { canvas: "." }, 'No address can have the canvas "."'],
  ["a canvas with the name ..", { canvas: ".." }, 'No address can have the canvas ".."'],
  ["half of a surrogate pair", { canvas: "\uD83D" }, "No address can have the canvas"],
  ["no address", { url: "canvas.example.com" }, '"url" must be an address'],
  ["a password", { url: "https://ada:hidden@canvas.example.com" }, "without a user and a password"],
])("%s is refused with one sentence", async (_name, wrong, words) => {
  const asking = askPosition({ secrets, canvas, url: "http://127.0.0.1:1", ...wrong });

  await expect(asking).rejects.toThrow(words);
  await expect(asking).rejects.not.toThrow("hidden");
});

test("a question is not sent on to another server", async () => {
  const heard: Array<string> = [];

  const other = await serve((_, response) => {
    heard.push("the other one");
    response.end(JSON.stringify({ history: "h1", position: 9 }));
  });

  const url = await serve((_, response) => {
    response.writeHead(307, { location: other }).end();
  });

  await expect(signPass({ secrets, canvas, person, url, can: ["view"] })).rejects.toThrow(
    "there is no pass",
  );
  expect(heard).toEqual([]);
});

test.each([
  ["a good one", signByHand(asked, header), { tag: "question" }],
  ["another secret", signByHand(asked, header, otherSecret), { why: "not_ours" }],
  ["a pass of a person", signByHand({ ...ada, canvas }), { why: "malformed" }],
  ["another canvas", signByHand({ ...asked, canvas: "plan" }, header), { why: "other_canvas" }],
  ["another purpose", signByHand({ ...asked, ask: "remove" }, header), { why: "malformed" }],
  ["an end that has come", signByHand({ ...asked, exp: asked.iat }, header), { why: "ended" }],
  [
    "a life of 61 seconds",
    signByHand({ ...asked, exp: asked.iat + 61 }, header),
    { why: "lives_too_long" },
  ],
])("a question with %s", async (_name, signed, wanted) => {
  expect(await readQuestion(signed, { secrets, canvas, now: start })).toMatchObject(wanted);
});

test("a question is no pass", async () => {
  const all = signByHand({ ...ada, ...asked, scope: "view" }, header);

  expect(await readPass(all, { secrets, canvas, history: "h1", now: start })).toEqual({
    tag: "refused",
    why: "malformed",
  });
});

test("the path of a canvas has its name encoded", () => {
  expect(pathOf("a plan/2")).toBe("sanguine/canvas/a%20plan%2F2/position");
});
