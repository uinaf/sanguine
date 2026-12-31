import { spawn } from "node:child_process";
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import type { Browser, BrowserContext, Locator, Page } from "playwright";
import { object, parse, record, string } from "valibot";
import { afterAll, beforeAll, expect, onTestFinished } from "vite-plus/test";

import { root } from "../../built.ts";
import { launchBrowser } from "../../launch.ts";
import { installedTool, tools } from "../../toolchain.ts";
import { packAll } from "../src/pack.ts";
import { openRegistry, type Registry } from "../src/registry.ts";
import { cleanEnvironment, run } from "../src/run.ts";

const starter = join(root, "examples/starter");
export const node = installedTool(root, tools.oldNode);
export const npm = join(node, "lib/node_modules/npm/bin/npm-cli.js");

export async function starterFiles(folder: string): Promise<Array<string>> {
  const tracked = await run("git", ["ls-files", "-z", "--cached", "--", "."], folder);

  if (tracked.code === 0) {
    return tracked.output
      .split("\0")
      .filter((path) => path !== "")
      .toSorted();
  }

  const found: Array<string> = [];

  async function walk(directory: string): Promise<void> {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === ".sanguine" || entry.name === ".git") {
        continue;
      }

      const path = join(directory, entry.name);

      if (entry.isDirectory()) {
        await walk(path);
      } else if (entry.isFile()) {
        found.push(relative(folder, path));
      }
    }
  }

  await walk(folder);

  return found.toSorted();
}

const Manifest = object({
  dependencies: record(string(), string()),
  devDependencies: record(string(), string()),
});

export const moved = 5;
export const standingServer = "standing-server.ts";

const standing = `
import { planner as real } from "./planner.ts";

export const planner: typeof real = {
  ...real,
  run: (canvas, stopped) => {
    let edits = 0;

    return real.run(
      {
        ...canvas,
        edit: (changes) => {
          edits += 1;

          return edits > ${moved} ? new Promise<never>(() => {}) : canvas.edit(changes);
        },
      },
      stopped,
    );
  },
};
`;

export let folder = "";
export let project = "";
export let effectProject = "";
let registry: Registry = { url: "", close: () => {} };
export let people: ReadonlyArray<BrowserContext> = [];
export let browser: Browser;

export const settings = () => ({
  ...cleanEnvironment(),
  PATH: `${join(node, "bin")}:/usr/bin:/bin`,
  HOME: folder,
  npm_config_registry: registry.url,
  npm_config_userconfig: join(folder, "empty.npmrc"),
  npm_config_cache: join(folder, ".npm"),
  npm_config_update_notifier: "false",
});

export async function install(cwd: string, ...extra: Array<string>) {
  const installed = await run(
    join(node, "bin/node"),
    [npm, "install", "--no-audit", "--no-fund", ...extra],
    cwd,
    settings(),
  );

  expect(installed, installed.problems).toMatchObject({ code: 0 });
}

export function setupStarter({ effect = true }: { effect?: boolean } = {}) {
  beforeAll(async () => {
    folder = await mkdtemp(join(tmpdir(), "sanguine-starter-"));
    project = join(folder, "my-canvas");
    effectProject = join(folder, "my-effect-canvas");

    const files = await starterFiles(starter);

    expect(files.filter((file) => file.endsWith("tsconfig.json"))).toEqual(["tsconfig.json"]);

    for (const file of files) {
      await cp(join(starter, file), join(project, file));
    }

    if (effect) {
      await cp(project, effectProject, { recursive: true });

      for (const file of ["plan.ts", "planner.ts", "server.ts"]) {
        await cp(join(effectProject, "effect", file), join(effectProject, file));
      }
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

    const server = await readFile(join(starter, "server.ts"), "utf8");

    await writeFile(join(project, "standing.ts"), standing);
    await writeFile(
      join(project, standingServer),
      server.replace('from "./planner.ts"', 'from "./standing.ts"'),
    );

    await install(project);

    if (effect) {
      await install(effectProject, "@sanguine.build/effect", "effect@^4.2.0");
    }

    expect(await readFile(join(project, "package-lock.json"), "utf8")).not.toContain(
      'node_modules/effect"',
    );

    browser = await launchBrowser();
    people = [await browser.newContext(), await browser.newContext()];
  }, 300_000);

  afterAll(async () => {
    await browser?.close();
    registry.close();
    await rm(folder, { recursive: true, force: true });
  });
}

export async function start(cwd: string, port = "0", command = [npm, "start"], doors = 1) {
  const child = spawn(join(node, "bin/node"), command, {
    ...{ cwd, env: { ...settings(), PORT: port }, detached: true },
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

    const urls = printed.match(/http:\/\/localhost:\d+/gu) ?? [];
    const [url] = urls;

    if (url !== undefined && urls.length >= doors) {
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
    urls: printed.match(/http:\/\/localhost:\d+/gu) ?? [],
    kill: async () => {
      press("SIGKILL");
      await ended.promise;
    },
    pressCtrlC: async () => {
      press("SIGINT");
      await ended.promise;

      return printed;
    },
  };
}

export async function openTab(url: string, person: number): Promise<Page> {
  const context = people[person];

  if (context === undefined) {
    throw new Error("there is no such person");
  }

  const page = await context.newPage();

  await page.goto(url);

  return page;
}

export const cardsOf = (page: Page): Promise<Array<string>> =>
  page
    .locator("article")
    .evaluateAll((cards) =>
      cards.map((card) => `${card.querySelector("input")?.value}: ${card.textContent}`),
    )
    .then((cards) => cards.map((card) => card.replaceAll(/−|\+/gu, "")).toSorted());

export const sumWeeks = (cards: Array<string>): number =>
  cards.reduce((sum, card) => sum + Number(/\d+$/u.exec(card)?.[0]), 0);

export const ask = "Move every task one week later";
export const lineOf = (words: string) => `Pretend planner, for you: ${ask}. ${words}`;

export const statusOf = (page: Page) => page.getByRole("status").textContent();

export const runOf = async (page: Page): Promise<string> =>
  (await page.locator(".runs > li").first().innerText())
    .replaceAll(/\s+/gu, " ")
    .replaceAll(/ \d\d:\d\d(?: [AP]M)?/gu, "");

export async function until<T>(
  read: () => Promise<T>,
  fits: (value: T) => boolean,
  what: string,
  ms = 5000,
): Promise<T> {
  const deadline = Date.now() + ms;
  let got = await read();

  while (!fits(got) && Date.now() < deadline) {
    await new Promise((resolve) => {
      setTimeout(resolve, 50);
    });
    got = await read();
  }

  expect(fits(got), what).toBe(true);

  return got;
}

export const weekOf = async (page: Page, title: string): Promise<number> => {
  const card = page.locator("article", {
    has: page.getByLabel(`Title of ${title}`, { exact: true }),
  });

  const text = await card.locator(".week span").textContent();

  return Number(/\d+/u.exec(text ?? "")?.[0]);
};

export const leaveUnreadable = (page: Page): Promise<void> =>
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

export async function copiedReview(name: string) {
  const source = join(root, "examples/review");
  const cwd = join(folder, name);

  for (const file of await starterFiles(source)) {
    await cp(join(source, file), join(cwd, file));
  }

  await install(cwd);

  return cwd;
}

export async function presses(page: Page, target: Locator, key: string): Promise<void> {
  await expect.poll(() => target.isEnabled()).toBe(true);

  for (let tabs = 0; tabs < 60; tabs += 1) {
    const way = await target.evaluate((element) => {
      const focused = document.activeElement ?? document.body;
      const isBefore = element.compareDocumentPosition(focused) & Node.DOCUMENT_POSITION_FOLLOWING;

      return element === focused ? "here" : isBefore ? "Shift+Tab" : "Tab";
    });

    if (way === "here") {
      await page.keyboard.press(key);

      return;
    }

    await page.keyboard.press(way);
  }

  throw new Error(`Tab does not reach ${String(target)}`);
}

export const focusOf = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const focused = document.activeElement;

    return focused === null || focused === document.body
      ? "nothing"
      : (focused.getAttribute("aria-label") ?? focused.textContent);
  });

export const button = (tab: Page, name: string) => tab.getByRole("button", { name, exact: true });

export const appearance = (tab: Page, name: string) =>
  button(tab, name).evaluate((element) => {
    const style = getComputedStyle(element);

    return [style.color, style.backgroundColor, style.borderStyle];
  });

export async function festival() {
  const source = join(root, "examples/page");
  const copy = await mkdtemp(join(folder, "festival-"));

  for (const file of await starterFiles(source)) {
    await cp(join(source, file), join(copy, file));
  }

  await install(copy);

  return copy;
}

export const refusal =
  "This page has too many changes that are not saved yet. Wait until they are saved, or drop some of them. Then make this change again.";
