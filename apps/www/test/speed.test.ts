import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect, test } from "vite-plus/test";

import { marks, openHome, ready } from "./home-host.ts";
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

test("speed measures the shared drawing and leaves it empty", async () => {
  const { host, visit } = await openHome();
  const token = assertionFor("ann@example.org");

  const { stdout } = await promisify(execFile)(process.execPath, [main, "--from", host.origin], {
    env: { ...process.env, ACCESS_TOKEN: token },
  });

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
  expect(await marks(page).count()).toBe(0);
  await page.reload();
  await ready(page);
  expect(await marks(page).count()).toBe(0);
}, 120_000);
