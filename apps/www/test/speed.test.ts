import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect, onTestFinished, test } from "vite-plus/test";

import { launchBrowser } from "../../../tools/launch.ts";
import { waitNewMark } from "../speed/probe.ts";
import { draw, marks, openHome, ready } from "./home-host.ts";
import { assertionFor } from "./restricted-host.ts";

const main = join(import.meta.dirname, "../speed/main.ts");

const rows = [
  "own ink in DOM (ms)",
  "own ink next frame (ms)",
  "peer cursor at move (ms)",
  "pen down to unfinished line (ms)",
  "pen up to saved stroke (ms)",
  "peer cursor frames/s",
  "peer cursor longest gap (ms)",
];

test("speed measures the shared drawing and leaves the strokes of others alone", async () => {
  const { host, visit } = await openHome();
  const token = assertionFor("ann@example.org");

  const ben = await visit("ben@example.org", 1280);
  let isOver = false;
  let drawn = 0;

  await ready(ben);

  const drawing = (async () => {
    while (!isOver) {
      await draw(ben, 620);
      drawn += 1;
      await expect.poll(() => marks(ben).count()).toBeGreaterThanOrEqual(drawn);
    }
  })();

  const { stdout } = await promisify(execFile)(process.execPath, [main, "--from", host.origin], {
    env: { ...process.env, ACCESS_TOKEN: token },
  });

  isOver = true;
  await drawing;
  expect(stdout).not.toContain(token);

  const lines = stdout.trim().split("\n");

  expect(lines[0]).toMatch(/^metric\s+median\s+p95\s+worst$/u);
  expect(lines).toHaveLength(rows.length + 1);

  for (const [index, name] of rows.entries()) {
    const line = lines[index + 1] ?? "";

    expect(line.startsWith(name), line).toBe(true);

    const cells = line.slice(name.length).trim().split(/\s+/u);

    expect(cells, name).toHaveLength(3);

    for (const cell of cells) {
      expect(cell, name).toMatch(/^-?\d+\.\d{2}$/u);
      expect(Number.isFinite(Number(cell)), `${name}: ${cell}`).toBe(true);
    }
  }

  const page = await visit("ann@example.org", 1280);

  await ready(page);
  expect(drawn).toBeGreaterThan(5);
  expect(await marks(page).count()).toBe(drawn);
  await expect.poll(() => marks(ben).count()).toBe(drawn);
}, 120_000);

test("a stroke that somebody else draws first is not taken for the own one", async () => {
  const browser = await launchBrowser();

  onTestFinished(() => browser.close());

  const page = await browser.newPage();

  await page.setContent(`<svg id="paper">
    <g data-mark="old" data-writer="Visitor-1"></g>
    <g data-mark="theirs" data-writer="Visitor-2"></g>
    <g data-mark="own" data-writer="Visitor-1"></g>
  </svg>`);
  expect(await waitNewMark(page, "Visitor-1", ["old"])).toBe("own");
});
