import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";

import { expect, test } from "vite-plus/test";

import { launchBrowser } from "../../../tools/launch.ts";
import type { surface } from "@sanguine.build/client/editor";

const entry = import.meta.resolve("@sanguine.build/client/editor");
const inkOf = (d: string) => JSON.stringify({ d, x: 0, y: 0, width: 4, color: "white" });

declare global {
  interface Window {
    surface: typeof surface;
    drawing: ReturnType<typeof surface>;
    marks: Array<{ id: string; writer: string; ink: string }>;
    calls: Array<ReadonlyArray<unknown>>;
  }
}

test("a mixed drag and a mixed delete each hand over one change", async () => {
  const browser = await launchBrowser();

  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 600 } });

    await page.route("https://sanguine.build/**", async (route) => {
      const path = new URL(route.request().url()).pathname;

      if (path === "/") {
        await route.fulfill({
          contentType: "text/html",
          body: `<body style="margin:0"><div id="editor" style="position:relative;width:100vw;height:100vh">
            <svg style="position:absolute;inset:0;width:100%;height:100%"></svg>
            <div style="position:absolute;left:550px;top:200px;width:160px;height:80px;background:#222" data-item="card"></div>
          </div>
          <script type="importmap">{"imports":{"valibot":"/valibot"}}</script>
          <script type="module">import {surface} from "/editor.ts"; window.surface = surface;</script>`,
        });

        return;
      }

      if (path === "/valibot") {
        await route.fulfill({
          contentType: "text/javascript",
          path: new URL(import.meta.resolve("valibot")).pathname,
        });

        return;
      }

      const file = new URL(`.${path}`, entry);

      await route.fulfill({
        contentType: "text/javascript",
        body: stripTypeScriptTypes(await readFile(file, "utf8")),
      });
    });
    await page.goto("https://sanguine.build/");

    await page.evaluate(
      ({ one, two }) => {
        const root = document.querySelector<HTMLElement>("#editor")!;
        const svg = document.querySelector("svg")!;

        window.calls = [];
        window.marks = [
          { id: "a", writer: "you", ink: one },
          { id: "b", writer: "you", ink: two },
        ];
        window.drawing = window.surface(
          svg,
          {
            save() {},
            select() {},
            zoom() {},
            change(changes) {
              window.calls.push(
                changes.map((change) => {
                  if (change.kind === "ink") {
                    if (change.ink === "") {
                      return ["ink", change.id, "", ""];
                    }

                    const { x, y }: { x: number; y: number } = JSON.parse(change.ink);

                    return ["ink", change.id, x, y];
                  }

                  return change.kind === "move"
                    ? ["move", change.id, change.to.x, change.to.y]
                    : ["remove", change.id];
                }),
              );
            },
          },
          null,
          {},
          root,
        );
        window.drawing.tool("select");
        window.drawing.render(window.marks);
        window.drawing.items([
          {
            id: "card",
            box: { x: 50, y: -100, width: 160, height: 80 },
            move() {},
            remove() {},
          },
        ]);
      },
      { one: inkOf("M-200 -100H-100"), two: inkOf("M-200 -50H-100") },
    );

    await page.mouse.move(260, 150);
    await page.mouse.down();
    await page.mouse.move(760, 320);
    await page.mouse.up();
    expect(await page.locator("[data-mark][aria-pressed='true']").count()).toBe(2);
    expect(await page.locator("[data-item='card'][data-selected='true']").count()).toBe(1);

    await page.mouse.move(570, 270);
    await page.mouse.down();
    await page.mouse.move(610, 290, { steps: 5 });
    await page.mouse.up();

    expect(await page.evaluate(() => window.calls)).toEqual([
      [
        ["ink", "a", 40, 20],
        ["ink", "b", 40, 20],
        ["move", "card", 90, -80],
      ],
    ]);

    await page.evaluate(() => {
      window.calls = [];
    });
    await page.locator("svg").focus();
    await page.keyboard.press("Delete");

    expect(await page.evaluate(() => window.calls)).toEqual([
      [
        ["ink", "a", "", ""],
        ["ink", "b", "", ""],
        ["remove", "card"],
      ],
    ]);
  } finally {
    await browser.close();
  }
});
