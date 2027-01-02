import type { Page } from "playwright";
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
import { openHost } from "./host.ts";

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

const tagOn = (page: Page) => page.locator("#peers [data-peer] text");
const viewOf = (page: Page) => page.locator("#paper").getAttribute("viewBox");

test("a person brings an own agent: the page gives the line, and the agent draws live for all", async () => {
  const { host, visit } = await openHome();
  const ann = await visit(1280);
  const ben = await visit(1280);

  await Promise.all([ann, ben].map(ready));

  const sheet = ann.getByRole("dialog", { name: "Bring your agent" });
  const line = ann.locator("#bring-ask");
  const other = await viewOf(ben);

  await ann.route("**/agents/connect", (route) =>
    route.continue({ postData: JSON.stringify({ x: 5000, y: 5000, width: 800, height: 600 }) }),
  );

  const outside: Array<string> = [];
  ann.on("request", (request) => {
    if (new URL(request.url()).origin !== host.origin) {
      outside.push(new URL(request.url()).origin);
    }
  });
  await ann.getByRole("button", { name: "Your agent" }).click();
  await expect.poll(() => ann.locator("#bring-setup").innerText()).toContain("opencode mcp");
  const setup = await ann.locator("#bring-setup").innerText();
  const prefix = `opencode mcp add sanguine --global --url ${host.origin}/mcp --header Sanguine-Client=`;
  expect(setup.startsWith(prefix)).toBe(true);
  const client = setup.slice(prefix.length);
  const headers = { ...json, "Sanguine-Client": client };
  const connect = ann.locator("#connect-agent");
  await ann.route("**/agents/connect", (route) => route.fulfill({ status: 403 }), { times: 1 });
  await connect.click();
  await ann.getByText(/need a drawing place/u).waitFor();
  await connect.click();
  await ann.getByText(/hasn’t found the tools/u).waitFor();
  expect(await line.textContent()).toBe("");
  expect(await ann.locator("#copy-ask").isDisabled()).toBe(true);
  expect(await ann.locator("#copy-ask").isVisible()).toBe(false);
  expect(outside).toEqual([]);
  await ann.keyboard.press("Escape");
  await ann.getByRole("button", { name: "Your agent" }).click();
  expect(await ann.locator("#bring-setup").innerText()).toBe(setup);

  const missing = await host.ask("/mcp", {
    method: "POST",
    headers,
    body: message("tools/call", { name: "join", arguments: {} }),
  });

  expect(parse(Answer, missing.text).result.isError).toBe(true);
  await host.ask("/mcp", { method: "POST", headers, body: message("tools/list") });
  await connect.click();
  await expect.poll(() => line.textContent()).toContain("sanguine.join");
  expect(await ann.locator("#copy-ask").isVisible()).toBe(true);
  expect(await line.textContent()).not.toContain(client);

  const call = async (name: string, values: object) => {
    const { text } = await host.ask("/mcp", {
      ...{ method: "POST", headers },
      body: message("tools/call", { name, arguments: values }),
    });

    const { isError, structuredContent } = parse(Answer, text).result;

    expect(isError, text).toBe(false);

    return structuredContent?.agent;
  };

  await ann.keyboard.press("Escape");
  const agent = await call("join", {});

  await sheet.waitFor({ state: "hidden" });
  await expect.poll(() => tagOn(ann).textContent()).toBe("Your agent");
  await expect.poll(() => tagOn(ben).textContent()).toMatch(/^[A-Z]\w+ [A-Z]\w+’s agent$/u);

  for (const [does, next] of [
    ["Pause my agent", "Resume my agent"],
    ["Resume my agent", "Pause my agent"],
  ] as const) {
    await ann.getByRole("button", { name: does }).click();
    await ann.getByRole("button", { name: next }).waitFor();
  }

  expect(await ben.locator("#pause-agent").isVisible()).toBe(false);

  await call("draw", { agent, strokes: "white circle 200,200 150" });
  await ben.locator("#peers polyline:not([points=''])").first().waitFor({ state: "attached" });
  await call("draw", {
    ...{ agent, strokes: "red circle 150,150 20\nred circle 250,150 20", done: true },
  });
  await expect.poll(() => marks(ben).count()).toBe(3);
  await expect
    .poll(() =>
      marks(ann).evaluateAll(
        (all) =>
          all.filter((mark) => {
            const box = mark.getBoundingClientRect();

            return (
              box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight
            );
          }).length,
      ),
    )
    .toBe(3);
  expect(await viewOf(ben)).toBe(other);
  await expect.poll(() => tagOn(ben).count()).toBe(0);
  await ben.locator("#drawers").click();
  await ben.getByRole("button", { name: /^Undo everything/u }).click();
  await expect.poll(() => marks(ann).count()).toBe(0);
});

test("the door for agents refuses browsers, other kinds of text and long ones", async () => {
  const host = await openHost();

  const ask = async (changes: object = {}) => {
    const { status } = await host.ask("/mcp", {
      ...{ method: "POST", headers: json, body: message("ping") },
      ...changes,
    });

    return status;
  };

  expect(await ask()).toBe(200);
  expect(await ask({ headers: { ...json, origin: host.origin } })).toBe(403);
  expect(await ask({ headers: { ...json, origin: "https://example.com" } })).toBe(403);
  expect(await ask({ headers: { "content-type": "text/plain" } })).toBe(415);
  expect(await ask({ body: " ".repeat(limits.messageBytes + 1) })).toBe(413);
  expect(await ask({ body: "{" })).toBe(400);
  expect(await ask({ method: "GET", body: undefined })).toBe(405);
});

test("a client learns the two tools, in the version that it asks for", async () => {
  const host = await openHost();
  const Any = pipe(string(), parseJson(), object({ result: unknown() }));

  const ask = async (method: string, params: object = {}) => {
    const { text } = await host.ask("/mcp", {
      ...{ method: "POST", headers: json },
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
