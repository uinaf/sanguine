import { spawn } from "node:child_process";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { BrowserContext, Page } from "playwright";
import { object, parse, record, string } from "valibot";
import { afterAll, beforeAll, expect, onTestFinished, test } from "vite-plus/test";

import { launchBrowser } from "../../launch.ts";
import { root } from "../../built.ts";
import { installedTool, tools } from "../../toolchain.ts";
import { packAll } from "../src/pack.ts";
import { openRegistry, type Registry } from "../src/registry.ts";
import { cleanEnvironment, run } from "../src/run.ts";

const starter = join(root, "examples/starter");
const node = installedTool(root, tools.oldNode);
const npm = join(node, "lib/node_modules/npm/bin/npm-cli.js");

const Manifest = object({
  dependencies: record(string(), string()),
  devDependencies: record(string(), string()),
});

let folder = "";
let project = "";
let registry: Registry = { url: "", close: () => {} };
let people: ReadonlyArray<BrowserContext> = [];
let closeBrowser = async () => {};

const settings = () => ({
  ...cleanEnvironment(),
  PATH: `${join(node, "bin")}:/usr/bin:/bin`,
  HOME: folder,
  npm_config_registry: registry.url,
  npm_config_userconfig: join(folder, "empty.npmrc"),
  npm_config_cache: join(folder, ".npm"),
  npm_config_update_notifier: "false",
});

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "sanguine-starter-"));
  project = join(folder, "my-canvas");

  const { output } = await run("git", ["ls-files", "."], starter);

  for (const file of output.trim().split("\n")) {
    await cp(join(starter, file), join(project, file));
  }

  const manifest = parse(
    Manifest,
    JSON.parse(await readFile(join(starter, "package.json"), "utf8")),
  );

  registry = await openRegistry(
    await packAll(join(folder, "tarballs")),
    Object.keys({ ...manifest.dependencies, ...manifest.devDependencies })
      .filter((name) => !name.startsWith("@sanguine.build/"))
      .map((name) => ({ folder: "examples/starter", name, servedAs: name })),
  );
  await writeFile(join(folder, "empty.npmrc"), "");

  const browser = await launchBrowser();

  closeBrowser = () => browser.close();
  people = [await browser.newContext(), await browser.newContext()];
});

afterAll(async () => {
  await closeBrowser();
  registry.close();
  await rm(folder, { recursive: true, force: true });
});

async function start(port = "0") {
  const child = spawn(join(node, "bin/node"), [npm, "start"], {
    ...{ cwd: project, env: { ...settings(), PORT: port }, detached: true },
    stdio: ["ignore", "pipe", "pipe"],
  });

  const ready = Promise.withResolvers<string>();
  const ended = Promise.withResolvers<number | null>();
  let printed = "";
  let isOver = false;

  const press = (signal: NodeJS.Signals) => {
    if (child.pid !== undefined && !isOver) {
      process.kill(-child.pid, signal);
    }
  };

  const read = (text: string) => {
    printed += text;

    const url = /http:\/\/localhost:\d+/u.exec(printed)?.[0];

    if (url !== undefined) {
      ready.resolve(url);
    }
  };

  child.stdout.setEncoding("utf8").on("data", read);
  child.stderr.setEncoding("utf8").on("data", read);
  child.once("close", (code) => {
    isOver = true;
    ready.reject(new Error(`npm start ended: ${printed}`));
    ended.resolve(code);
  });
  onTestFinished(() => {
    press("SIGKILL");
  });

  return {
    url: await ready.promise,
    pressCtrlC: async () => {
      press("SIGINT");
      await ended.promise;

      return printed;
    },
  };
}

async function openTab(url: string, person: number): Promise<Page> {
  const context = people[person];

  if (context === undefined) {
    throw new Error("there is no such person");
  }

  const page = await context.newPage();

  await page.goto(url);

  return page;
}

const cardsOf = (page: Page): Promise<Array<string>> =>
  page
    .locator("article")
    .evaluateAll((cards) =>
      cards.map((card) => `${card.querySelector("input")?.value}: ${card.textContent}`),
    )
    .then((cards) => cards.map((card) => card.replaceAll(/−|\+/gu, "")).toSorted());

const sumWeeks = (cards: Array<string>): number =>
  cards.reduce((sum, card) => sum + Number(/\d+$/u.exec(card)?.[0]), 0);

const leaveUnreadable = (page: Page): Promise<void> =>
  page.evaluate(async () => {
    for (const { name = "" } of await indexedDB.databases()) {
      const opening = indexedDB.open(name);

      await new Promise((resolve) => {
        opening.addEventListener("success", resolve);
      });

      const writing = opening.result.transaction("tabs", "readwrite");

      writing.objectStore("tabs").put({ person: "you", from: "a newer version" }, "a closed tab");
      await new Promise((resolve) => {
        writing.addEventListener("complete", resolve);
      });
      opening.result.close();
    }
  });

test("a copy of the starter runs with one command, and a person and the agent change the same cards", async () => {
  const installed = await run(
    join(node, "bin/node"),
    [npm, "install", "--no-audit", "--no-fund"],
    project,
    settings(),
  );

  expect(installed, installed.problems).toMatchObject({ code: 0 });

  const first = await start();
  const ann = await openTab(first.url, 0);

  await ann.getByRole("button", { name: "Add 12 cards" }).click();
  await expect.poll(() => cardsOf(ann)).toHaveLength(12);

  const bob = await openTab(first.url, 1);

  await expect.poll(() => cardsOf(bob)).toHaveLength(12);

  const before = await cardsOf(ann);
  const ask = ann.getByRole("button", { name: "Move every task one week later", exact: true });

  await ask.click();
  await bob.getByText("Pretend planner is at work. You can edit too.").waitFor();
  await bob.locator("input").nth(5).fill("Written while it works");
  await bob.locator("input").nth(5).press("Enter");
  await expect.poll(() => ask.isEnabled(), { timeout: 30_000 }).toBe(true);
  await expect.poll(() => bob.getByRole("status").textContent()).toBe("Saved");

  const after = await cardsOf(bob);

  expect(sumWeeks(after)).toBe(sumWeeks(before) + 12);
  expect(after.filter((card) => card.startsWith("Written while it works"))).toHaveLength(1);
  expect(await cardsOf(ann)).toEqual(after);

  await ann.getByRole("button", { name: "Undo" }).click();
  await bob.getByText("12 cards are back").waitFor();
  expect(sumWeeks(await cardsOf(bob))).toBe(sumWeeks(before));
  await expect.poll(() => cardsOf(ann)).toEqual(await cardsOf(bob));

  const back = await cardsOf(bob);

  expect(back.filter((card) => card.startsWith("Written while it works"))).toHaveLength(1);
  await ask.click();
  await ann.getByRole("button", { name: "Stop" }).click();
  await bob.getByText("Stopped by you").waitFor();

  const stopped = await cardsOf(bob);

  await bob.close();
  expect(await first.pressCtrlC()).toContain("12 tasks moved");
  await ann.getByText("No connection").waitFor();
  await ann.locator("input").first().fill("Written without a server");
  await ann.locator("input").first().press("Enter");
  await ann.getByText("Kept on this device. No connection").waitFor();
  await ann.close();

  const second = await start(new URL(first.url).port);
  const cat = await openTab(second.url, 0);

  await expect.poll(() => cardsOf(cat)).toEqual(stopped);
  await cat.getByText("Not saved: title Written without a server.").waitFor();
  await cat.getByRole("button", { name: "Send again" }).click();
  await expect
    .poll(async () => (await cardsOf(cat)).filter((card) => card.startsWith("Written without")))
    .toHaveLength(1);
  await expect.poll(() => cat.getByRole("status").textContent()).toBe("Saved");
  expect(await cat.getByRole("alert").count()).toBe(0);

  const unreadable = cat
    .getByRole("alert")
    .filter({ hasText: "A closed tab has changes that this page cannot read." });

  expect(await unreadable.count()).toBe(0);
  await leaveUnreadable(cat);
  await cat.reload();
  await unreadable.waitFor();
  await expect.poll(() => cat.getByRole("status").textContent()).toBe("Saved");
  await second.pressCtrlC();
});

test("the types of the copied starter fit", async () => {
  expect(await run(join(root, "node_modules/.bin/tsc"), ["-p", "."], project)).toEqual({
    ...{ code: 0, output: "", problems: "" },
  });
});
