import {
  array,
  boolean,
  number,
  object,
  optional,
  parse,
  parseJson,
  pipe,
  string,
  unknown,
} from "valibot";
import { expect, test } from "vite-plus/test";

import { ownAgents as limits } from "../worker/limits.ts";
import { marks, openHome, ready } from "./home-host.ts";
import { assertionFor, openRestricted } from "./restricted-host.ts";

const Answer = pipe(
  string(),
  parseJson(),
  object({
    id: number(),
    result: object({
      ...{ content: array(object({ text: string() })), isError: boolean() },
      structuredContent: optional(object({ agent: string() })),
    }),
  }),
);

const json = { "content-type": "application/json" };

const message = (method: string, params: object = {}) =>
  JSON.stringify({ jsonrpc: "2.0", id: 1, method, params });

test("an agent from outside draws live next to people as the agent of its person", async () => {
  const { host, visit } = await openHome();
  const ann = await visit("ann@example.org", 1280);
  const ben = await visit("ben@example.org", 1280);

  await Promise.all([ann, ben].map(ready));

  const code = await ann.evaluate(async () => {
    const body = JSON.stringify({ x: 0, y: 0, width: 800, height: 600 });

    return (await fetch("/agents/code", { method: "POST", body })).text();
  });

  const call = async (name: string, values: object) => {
    const { text } = await host.ask("/mcp", {
      ...{ method: "POST", signed: assertionFor("ann@example.org"), headers: json },
      body: message("tools/call", { name, arguments: values }),
    });

    const { isError, structuredContent } = parse(Answer, text).result;

    expect(isError, text).toBe(false);

    return structuredContent?.agent;
  };

  const agent = await call("join", { code });

  const tag = ben
    .locator("#peers [data-peer] text")
    .filter({ hasText: /^[A-Z]\w+ [A-Z]\w+’s agent$/u });

  await tag.waitFor();
  await call("draw", { agent, strokes: "white circle 200,200 150" });
  await ben.locator("#peers polyline:not([points=''])").first().waitFor({ state: "attached" });
  await call("draw", {
    agent,
    strokes: "red circle 150,150 20\nred circle 250,150 20",
    done: true,
  });
  await expect.poll(() => marks(ben).count()).toBe(3);
  await tag.waitFor({ state: "detached" });
  await ben.locator("#drawers").click();
  await ben.getByRole("button", { name: /^Undo everything/u }).click();
  await expect.poll(() => marks(ann).count()).toBe(0);
});

test("the door for agents refuses browsers, strangers, other kinds of text and long ones", async () => {
  const host = await openRestricted();
  const signed = assertionFor("ann@example.org");

  const ask = async (changes: object = {}) => {
    const { status } = await host.ask("/mcp", {
      ...{ method: "POST", signed, headers: json, body: message("ping") },
      ...changes,
    });

    return status;
  };

  expect(await ask()).toBe(200);
  expect(await ask({ signed: undefined })).toBe(403);
  expect(await ask({ signed: assertionFor("eve@example.org") })).toBe(403);
  expect(await ask({ headers: { ...json, origin: host.origin } })).toBe(403);
  expect(await ask({ headers: { ...json, origin: "https://example.com" } })).toBe(403);
  expect(await ask({ headers: { "content-type": "text/plain" } })).toBe(415);
  expect(await ask({ body: " ".repeat(limits.messageBytes + 1) })).toBe(413);
  expect(await ask({ body: "{" })).toBe(400);
  expect(await ask({ method: "GET", body: undefined })).toBe(405);
});

test("a client learns the two tools, in the version that it asks for", async () => {
  const host = await openRestricted();
  const Any = pipe(string(), parseJson(), object({ result: unknown() }));

  const ask = async (method: string, params: object = {}) => {
    const { text } = await host.ask("/mcp", {
      ...{ method: "POST", signed: assertionFor("ann@example.org"), headers: json },
      body: message(method, params),
    });

    return parse(Any, text).result;
  };

  for (const version of ["2025-06-18", "2025-11-25"]) {
    expect(await ask("initialize", { protocolVersion: version })).toMatchObject({
      protocolVersion: version,
      capabilities: { tools: {} },
    });
  }

  expect(await ask("tools/list")).toMatchObject({
    tools: [{ name: "join", outputSchema: { required: ["agent"] } }, { name: "draw" }],
  });
});
