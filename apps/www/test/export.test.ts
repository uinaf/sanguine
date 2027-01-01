import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { object, parse, parseJson, pipe, string } from "valibot";
import { expect, onTestFinished, test } from "vite-plus/test";

import { launchBrowser } from "../../../tools/launch.ts";
import { readDrawing } from "../export/drawing-file.ts";
import older from "./older-drawing.json" with { type: "json" };
import { assertionFor, openRestricted, visit } from "./restricted-host.ts";
import type { Restricted } from "./restricted-page.ts";

declare const restricted: Restricted;

const Line = pipe(string(), parseJson(), object({ ink: string() }));
const main = join(import.meta.dirname, "../export/main.ts");

const strokesIn = (drawing: typeof older.drawing) =>
  readDrawing({ ...drawing, file: "sanguine-drawing-1" })
    .map(({ id, ink, by }) => ({ id, ink, by }))
    .toSorted((one, other) => one.id.localeCompare(other.id));

test("a drawing of the version before undo is read back as its page showed it", () => {
  expect(strokesIn(older.drawing)).toEqual(
    older.shown.toSorted((one, other) => one.id.localeCompare(other.id)),
  );
});

test("a file with a damaged entry is not read in part", () => {
  const entries = older.drawing.entries.with(2, "AAAA");

  expect(() => strokesIn({ ...older.drawing, entries })).toThrow("entry 3 is damaged");
});

test("take writes the whole drawing into a private file, and never over another or into Git", async () => {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-export-"));
  const [file, ca] = [join(folder, "drawing.json"), join(folder, "ca.pem")];

  onTestFinished(() => rm(folder, { recursive: true }));

  const host = await openRestricted();
  const browser = await launchBrowser();

  onTestFinished(() => browser.close());

  const page = await visit(browser, host.origin, assertionFor("ann@example.org"));
  const inks = ["M1 1L2 2", `M0 0${"L3 4".repeat(5000)}`, "M5 5L6 6"];

  const saved = await page.evaluate(async (all) => {
    const canvas = await restricted.open();
    const answers: Array<string> = [];

    for (const ink of all) {
      answers.push(await canvas.save(ink));
    }

    return answers;
  }, inks);

  expect(saved).toEqual(["saved", "saved", "saved"]);
  await writeFile(ca, host.ca);

  const run = (...args: ReadonlyArray<string>) =>
    promisify(execFile)(process.execPath, [main, ...args], {
      env: {
        ...process.env,
        ACCESS_TOKEN: assertionFor("ben@example.org"),
        NODE_EXTRA_CA_CERTS: ca,
      },
    });

  const take = (to: string) => run("take", "--from", host.origin, "--to", to);

  expect((await take(file)).stdout).toBe("3 strokes from 3 entries, read back\n");
  expect((await stat(file)).mode & 0o777).toBe(0o600);

  const before = await readFile(file, "utf8");
  const { stdout } = await run("read", file);

  expect(
    stdout
      .trim()
      .split("\n")
      .map((line) => parse(Line, line).ink),
  ).toEqual(inks);
  await expect(take(file)).rejects.toThrow("EEXIST");
  expect(await readFile(file, "utf8")).toBe(before);
  await symlink(import.meta.dirname, join(folder, "link"));
  await expect(take(join(folder, "link/drawing.json"))).rejects.toThrow("Git checkout");
});
