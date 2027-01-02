import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { BrowserContextOptions } from "playwright";
import { build } from "vite";
import { expect } from "vite-plus/test";

import { launchBrowser } from "../../../tools/launch.ts";

export const before = ["translate(0 -50)", "translate(0 50)"];

const standIn = `export async function openDrawing({ onChange }) {
  let marks = window.defaultMarks;
  let places = new Map();
  window.drags = [];
  window.preview = (id, x, y) => { places = id ? new Map([[id, { x, y }]]) : new Map(); onChange(); };
  let number = 0;
  const show = (next) => { marks = next; onChange(); };
  return {
    loaded: Promise.resolve(), marks: () => marks, peers: () => [], here: () => [], unsaved: () => [],
    drags: () => places, showDrag(ids, by) { window.drags.push([ids, by]); },
    state: () => ({ isSaved: true, waiting: 0, keeping: 0, why: null, canEdit: true, you: "ann" }),
    save: async () => {}, drop: async () => {}, sendAgain: async () => {}, showPresence() {}, close() {},
    async saveAll(changes) {
      const inks = new Map(changes.map(({ id, ink }) => [id, ink]));
      show(marks.map((mark) => ({ ...mark, ink: inks.get(mark.id) ?? mark.ink })));
    },
    addAll(inks) {
      const old = marks;
      const added = inks.map((ink) => ({ id: "new" + number++, ink, writer: "ann" }));
      const { promise: saved, reject } = Promise.withResolvers();
      window.refuse = () => { show(old); reject(new Error("The canvas is full.")); };
      show([...marks, ...added]);
      return { ids: added.map(({ id }) => id), saved };
    },
  };
}`;

export async function openEditor(
  cleanup: AsyncDisposableStack,
  path = "/",
  look: BrowserContextOptions = { viewport: { width: 1000, height: 600 } },
) {
  const outDir = await mkdtemp(join(tmpdir(), "editor-"));
  cleanup.defer(() => rm(outDir, { recursive: true, force: true }));

  await build({
    root: import.meta.dirname,
    configFile: false,
    logLevel: "error",
    build: {
      outDir,
      rolldownOptions: {
        input: join(import.meta.dirname, "editor-page.ts"),
        external: ["@sanguine.build/client/browser"],
        output: { entryFileNames: "editor.js" },
      },
    },
  });

  const script = await readFile(join(outDir, "editor.js"), "utf8");

  const files = new Map([
    ["/editor.js", { contentType: "text/javascript", body: script }],
    ["/browser.js", { contentType: "text/javascript", body: standIn }],
  ]);

  const browser = cleanup.use(await launchBrowser());
  const page = await browser.newPage(look);

  await page.route("https://sanguine.build/**", (route) =>
    route.fulfill(
      files.get(new URL(route.request().url()).pathname) ?? {
        contentType: "text/html",
        body: `<!doctype html><body><script type="importmap">{"imports":{"@sanguine.build/client/browser":"/browser.js"}}</script>
          <script type="module" src="/editor.js"></script>`,
      },
    ),
  );
  await page.goto(`https://sanguine.build${path}`);

  const shown = () =>
    page
      .locator("[data-mark]")
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("transform")));

  const selectBoth = async () => {
    await expect.poll(shown).toEqual(before);
    await page.mouse.move(350, 200);
    await page.mouse.down();
    await page.mouse.move(650, 400);
    await page.mouse.up();
  };

  return { page, shown, selectBoth, undo: page.getByRole("button", { name: "Undo" }) };
}
