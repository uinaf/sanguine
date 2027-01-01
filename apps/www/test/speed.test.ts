import { execFile } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect, onTestFinished, test } from "vite-plus/test";

import { root } from "../../../tools/built.ts";
import { launchBrowser } from "../../../tools/launch.ts";
import { requireFrames, waitNewMark } from "../speed/probe.ts";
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

  await ready(ben);
  await draw(ben, 620);
  await expect.poll(() => marks(ben).count()).toBe(1);
  await ready(ben);

  const run = (token: string) =>
    promisify(execFile)(process.execPath, [main, "--from", host.origin], {
      env: { ...process.env, ACCESS_TOKEN: token },
    });

  const { stdout } = await run(token);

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
  await expect.poll(() => marks(page).count()).toBe(1);
  await expect.poll(() => marks(ben).count()).toBe(1);

  const kept = join(root, ".sanguine/speed", `${new URL(host.origin).host.replace(":", "-")}.json`);

  onTestFinished(() => rm(kept, { force: true }));

  const good = await readFile(kept, "utf8");

  expect(JSON.parse(good)).toHaveLength(2);
  await expect(run("expired")).rejects.toThrow(/The page answered 403/u);
  expect(await readFile(kept, "utf8"), "a bad sign-in says nothing about the profiles").toBe(good);
  await writeFile(kept, good.slice(0, 20));
  await expect(run("expired"), "half a file is no profile").rejects.toThrow(
    /The page answered 403/u,
  );
  await writeFile(kept, JSON.stringify(["0", "0"]));
  await expect(run(token)).rejects.toThrow(/does not know the profiles of the last run/u);
  await expect(readFile(kept)).rejects.toThrow(/ENOENT/u);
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

test("a browser that draws an empty page slowly measures nothing", async () => {
  const browser = await launchBrowser();

  onTestFinished(() => browser.close());

  const slow = await browser.newPage();

  await slow.evaluate(() => {
    window.requestAnimationFrame = (act) =>
      window.setTimeout(() => {
        act(performance.now());
      }, 90);
  });
  await expect(requireFrames(slow)).rejects.toThrow(/only 1[01] times per second/u);
});
