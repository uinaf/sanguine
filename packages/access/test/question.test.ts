import { createServer, type RequestListener } from "node:http";

import { number, object, parse } from "valibot";
import { expect, onTestFinished, test } from "vite-plus/test";

import { readPass, signPass } from "../src/access.ts";
import { pathOf, readQuestion } from "../src/inside.ts";
import { ada, otherSecret, secret, signByHand, start } from "./by-hand.ts";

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

test.each(["", "/", "/behind/a/path"])(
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
      `${at === "/" ? "" : at}/sanguine/canvas/a%20plan%2F2/position`,
    ]);
    expect(await Promise.all(questions)).toEqual([{ tag: "question" }]);
  },
);

test.each<[string, RequestListener]>([
  ["refuses", (_, response) => response.writeHead(403).end()],
  ["answers something else", (_, response) => response.end('{"history":"","position":1}')],
  ["answers with no JSON", (_, response) => response.end("hello")],
  ["breaks off", ({ socket }) => socket.destroy()],
])("a server that %s gives no pass", async (_name, listener) => {
  const url = await serve(listener);

  await expect(signPass({ secrets, canvas, person, url, can: ["view"] })).rejects.toMatchObject({
    ...{ name: "CannotSign", message: expect.stringContaining('"a plan/2"') },
    cause: expect.any(Error),
  });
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
