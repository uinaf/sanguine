import { join } from "node:path";

import { defineAgent } from "@sanguine.build/client/agent";
import { build } from "vite";
import { expect, onTestFinished, test } from "vite-plus/test";

import { launchBrowser } from "../../../tools/launch.ts";
import { open } from "../../server/test/harness.ts";
import { Board, Card } from "./canvas-plan.ts";

const files = (async () => {
  const built = await build({
    ...{ root: join(import.meta.dirname, "page"), configFile: false, logLevel: "warn" },
    define: { "process.env.NODE_ENV": '"development"' },
    build: {
      ...{ write: false, minify: false, target: "esnext" },
      rolldownOptions: {
        input: join(import.meta.dirname, "page/canvas.ts"),
        output: { entryFileNames: "main.js" },
      },
    },
  });

  if (!("output" in built)) {
    throw new Error("the page did not build");
  }

  return new Map(
    built.output.map((file) => [
      `/${file.fileName}`,
      file.type === "chunk" ? file.code : Buffer.from(file.source),
    ]),
  );
})();

async function visit(extra: Pick<NonNullable<Parameters<typeof open>[0]>, "agents"> = {}) {
  const built = await files;

  const { server } = await open({
    canvases: [Board],
    ...extra,
    page: async () => ({
      middlewares: ({ url = "" }, response) => {
        const isHome = url === "/";
        const type = isHome ? "text/html" : url.endsWith(".wasm") ? "application/wasm" : "";

        const body = isHome
          ? '<!doctype html><body style="margin:0"><script type="module" src="/main.js"></script>'
          : built.get(url);

        response.writeHead(body === undefined ? 404 : 200, {
          "Content-Type": type || "text/javascript",
        });
        response.end(body);
      },
      close: async () => {},
    }),
  });

  const browser = await launchBrowser();

  onTestFinished(() => browser.close());

  const page = await browser.newPage({ viewport: { width: 1000, height: 600 } });

  await page.goto(server.url);

  return { page, server };
}

const at = (page: Awaited<ReturnType<typeof visit>>["page"]) =>
  page.locator("[data-item]").evaluate((node) => ({
    id: node.getAttribute("data-item"),
    x: Number.parseFloat(node.style.left),
    y: Number.parseFloat(node.style.top),
  }));

test("an app canvas renders its nodes through views, moves by the native point, and survives a reload", async () => {
  const { page } = await visit();

  await page.getByRole("button", { name: "Add card" }).click();
  await expect.poll(() => page.locator("[data-item]").count()).toBe(1);
  await expect.poll(() => page.locator("[data-item] article input").count()).toBe(1);
  expect(await page.locator("[data-item]").getAttribute("aria-label")).toBe("Card one");
  expect(await at(page)).toMatchObject({ x: 50, y: -100 });

  const box = await page.locator("[data-item]").boundingBox();

  if (box === null) {
    throw new Error("The card has no box");
  }

  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.8);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5 + 40, box.y + box.height * 0.8 + 20, {
    steps: 5,
  });
  await page.mouse.up();

  await expect.poll(() => at(page)).toMatchObject({ x: 90, y: -80 });
  await page.getByRole("button", { name: "Pen" }).click();
  await page.mouse.move(300, 400);
  await page.mouse.down();
  await page.mouse.move(400, 420, { steps: 5 });
  await page.mouse.up();
  await expect.poll(() => page.locator("[data-mark]").count()).toBe(1);

  await page.reload();
  await expect.poll(() => page.locator("[data-item]").count()).toBe(1);
  expect(await at(page)).toMatchObject({ x: 90, y: -80 });
  await expect.poll(() => page.locator("[data-mark]").count()).toBe(1);
});

test("a drag holds every selected node, refuses an agent there, and lets go after the drop", async () => {
  const before = Promise.withResolvers<void>();
  const after = Promise.withResolvers<void>();
  let heldAnswer: string | undefined;
  let afterAnswer: string | undefined;

  const hitter = defineAgent(Board, {
    name: "Hitter",
    task: "Try to move the card",
    run: async (canvas) => {
      await before.promise;

      const card = canvas.list(Card)[0];

      if (card === undefined) {
        heldAnswer = "no card";

        return;
      }

      const first = await canvas.edit(Card.move(card, { x: card.x + 100, y: card.y }));

      heldAnswer = first.status === "refused" ? first.code : first.status;

      await after.promise;

      const now = canvas.list(Card)[0];

      if (now === undefined) {
        afterAnswer = "no card";

        return;
      }

      const second = await canvas.edit(Card.move(now, { x: now.x + 10, y: now.y }));

      afterAnswer = second.status === "refused" ? second.code : second.status;
    },
  });

  const { page, server } = await visit({ agents: [hitter] });

  await page.getByRole("button", { name: "Add card" }).click();
  await expect.poll(() => page.locator("[data-item]").count()).toBe(1);

  const started = await fetch(`${server.url}/sanguine/agents/Hitter`, {
    method: "POST",
    headers: { origin: server.url },
  });

  expect(started.status).toBe(202);

  const box = await page.locator("[data-item]").boundingBox();

  if (box === null) {
    throw new Error("The card has no box");
  }

  const from = { x: box.x + box.width * 0.5, y: box.y + box.height * 0.8 };

  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 20, { steps: 5 });
  await page.waitForTimeout(300);
  before.resolve();
  await expect.poll(() => heldAnswer).toBe("held");
  await page.mouse.up();
  await expect.poll(() => at(page)).toMatchObject({ x: 90, y: -80 });
  await expect.poll(() => page.locator(".sanguine-status").textContent()).toBe("Saved");
  after.resolve();
  await expect.poll(() => afterAnswer).toBe("saved");
  await expect.poll(() => at(page)).toMatchObject({ x: 100, y: -80 });
});
