import { spawn } from "node:child_process";
import { access, cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { isDeepStrictEqual } from "node:util";

import type { Browser, BrowserContext, Locator, Page } from "playwright";
import { object, parse, record, string } from "valibot";
import { build, preview } from "vite";
import { afterAll, beforeAll, expect, onTestFinished, test } from "vite-plus/test";

import { browserName } from "../../browser.ts";
import { fillPage } from "../../fill-page.ts";
import { launchBrowser } from "../../launch.ts";
import { starts, startTogether } from "../../start-together.ts";
import { root } from "../../built.ts";
import { installedTool, tools } from "../../toolchain.ts";
import { packAll } from "../src/pack.ts";
import { openRegistry, type Registry } from "../src/registry.ts";
import { cleanEnvironment, run } from "../src/run.ts";
import {
  checkClosedPaper,
  drawAlone,
  drawTogether,
  recover,
  switchWhileDrawing,
  watchDrawing,
} from "./editor-app/test/journey.ts";

const starter = join(root, "examples/starter");
const node = installedTool(root, tools.oldNode);
const npm = join(node, "lib/node_modules/npm/bin/npm-cli.js");

async function starterFiles(folder: string): Promise<Array<string>> {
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

const moved = 5;
const standingServer = "standing-server.ts";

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

let folder = "";
let project = "";
let effectProject = "";
let registry: Registry = { url: "", close: () => {} };
let people: ReadonlyArray<BrowserContext> = [];
let browser: Browser;

const settings = () => ({
  ...cleanEnvironment(),
  PATH: `${join(node, "bin")}:/usr/bin:/bin`,
  HOME: folder,
  npm_config_registry: registry.url,
  npm_config_userconfig: join(folder, "empty.npmrc"),
  npm_config_cache: join(folder, ".npm"),
  npm_config_update_notifier: "false",
});

async function install(cwd: string, ...extra: Array<string>) {
  const installed = await run(
    join(node, "bin/node"),
    [npm, "install", "--no-audit", "--no-fund", ...extra],
    cwd,
    settings(),
  );

  expect(installed, installed.problems).toMatchObject({ code: 0 });
}

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), "sanguine-starter-"));
  project = join(folder, "my-canvas");
  effectProject = join(folder, "my-effect-canvas");

  const files = await starterFiles(starter);

  expect(files.filter((file) => file.endsWith("tsconfig.json"))).toEqual(["tsconfig.json"]);

  for (const file of files) {
    await cp(join(starter, file), join(project, file));
  }

  await cp(project, effectProject, { recursive: true });

  for (const file of ["plan.ts", "planner.ts", "server.ts"]) {
    await cp(join(effectProject, "effect", file), join(effectProject, file));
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
  await install(effectProject, "@sanguine.build/effect", "effect@^4.2.0");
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

async function start(cwd: string, port = "0", command = [npm, "start"], doors = 1) {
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

async function openTab(url: string, person: number): Promise<Page> {
  const context = people[person];

  if (context === undefined) {
    throw new Error("there is no such person");
  }

  const page = await context.newPage();

  await page.goto(url);

  return page;
}

test("a clean React app draws locally and shares a room from the same packed editor", async () => {
  const source = join(root, "tools/pack/test/editor-app");
  const app = join(folder, "planning-app");

  for (const file of await starterFiles(source)) {
    if (!file.startsWith("test/")) {
      await cp(join(source, file), join(app, file));
    }
  }

  await install(app);
  const checked = await run(join(node, "bin/node"), [npm, "run", "check"], app, settings());
  expect(checked, checked.output).toMatchObject({ code: 0 });
  await build({ root: app, logLevel: "error" });

  const site = await preview({
    root: app,
    preview: { port: 0, host: "127.0.0.1" },
    logLevel: "error",
  });

  const local = await browser.newPage();
  const asked: Array<string> = [];
  local.on("request", (request) => asked.push(new URL(request.url()).pathname));

  try {
    await drawAlone(local, site.resolvedUrls?.local[0] ?? "");
    expect(asked.filter((path) => path.includes("wasm") || path.includes("sanguine/"))).toEqual([]);
  } finally {
    await local.close();
    await site.close();
  }

  const server = await start(app);
  const ann = await browser.newPage();
  const ben = await browser.newPage();
  const later = await browser.newPage();
  const restricted = await browser.newPage();
  const url = `${server.url}/?room=drawing`;

  try {
    await drawTogether({ ann, ben, later }, url);
    await watchDrawing({ ann, ben }, url);
    await switchWhileDrawing(later, url);
    await checkClosedPaper(restricted, url);

    const [one] = people;

    if (one === undefined) {
      throw new Error("there is no such person");
    }

    await recover(one, ben, url);
    await server.kill();
    await expect.poll(() => ben.locator(".sanguine-status").textContent()).toBe("No connection.");
    await ben.getByRole("button", { name: "Rectangle" }).click();
    await ben.mouse.move(700, 480);
    await ben.mouse.down();
    await ben.mouse.move(760, 520);
    await ben.mouse.up();
    await expect
      .poll(() => ben.locator(".sanguine-status").textContent())
      .toBe("No connection. 1 change is not saved yet. Kept on this device.");
  } finally {
    await Promise.all([ann.close(), ben.close(), later.close(), restricted.close()]);
  }
});

const cardsOf = (page: Page): Promise<Array<string>> =>
  page
    .locator("article")
    .evaluateAll((cards) =>
      cards.map((card) => `${card.querySelector("input")?.value}: ${card.textContent}`),
    )
    .then((cards) => cards.map((card) => card.replaceAll(/−|\+/gu, "")).toSorted());

const sumWeeks = (cards: Array<string>): number =>
  cards.reduce((sum, card) => sum + Number(/\d+$/u.exec(card)?.[0]), 0);

const ask = "Move every task one week later";
const lineOf = (words: string) => `Pretend planner, for you: ${ask}. ${words}`;

const statusOf = (page: Page) => page.getByRole("status").textContent();

const runOf = async (page: Page): Promise<string> =>
  (await page.locator(".runs > li").first().innerText())
    .replaceAll(/\s+/gu, " ")
    .replaceAll(/ \d\d:\d\d(?: [AP]M)?/gu, "");

async function until<T>(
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

const weekOf = async (page: Page, title: string): Promise<number> => {
  const card = page.locator("article", {
    has: page.getByLabel(`Title of ${title}`, { exact: true }),
  });

  const text = await card.locator(".week span").textContent();

  return Number(/\d+/u.exec(text ?? "")?.[0]);
};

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

async function copiedReview(name: string) {
  const source = join(root, "examples/review");
  const cwd = join(folder, name);

  for (const file of await starterFiles(source)) {
    await cp(join(source, file), join(cwd, file));
  }

  await install(cwd);

  return cwd;
}

test("two reviewers share one packed incident and a later edit expires approval", async () => {
  const cwd = await copiedReview("review");

  expect(await run(join(root, "node_modules/.bin/tsc"), ["-p", "."], cwd)).toEqual({
    ...{ code: 0, output: "", problems: "" },
  });

  const server = await start(cwd);
  const first = await openTab(server.url, 0);
  const second = await openTab(server.url, 1);
  onTestFinished(async () => {
    await Promise.all([first.close(), second.close()]);
  });
  await first.getByLabel("Reply as Reviewer 1").fill("Mobile checkout is clear.");
  await first.getByRole("button", { name: "Comment" }).click();
  await first.getByText("Mobile checkout is clear.").waitFor();
  await second.reload();
  await second.getByText("Mobile checkout is clear.").waitFor();
  await second.getByRole("button", { name: "Approve" }).click();
  await second.getByText(/Reviewer 2 approved revision 1/u).waitFor();
  expect(await second.locator(".incident strong").innerText()).toBe("Investigating");
  await second.getByRole("button", { name: "Show the next on-call edit" }).click();
  await second.getByText("Errors recurring").waitFor();
  await first.reload();
  expect(await statusOf(first)).toContain("Approval outdated");
  expect(await first.getByRole("button", { name: "Approve" }).count()).toBe(0);
  await server.kill();
});

test("a packed review can be discussed and decided with only the keyboard", async () => {
  const server = await start(await copiedReview("keyboard"));
  const page = await openTab(server.url, 0);
  onTestFinished(() => page.close());
  const button = (name: string) => page.getByRole("button", { name, exact: true });

  await presses(page, page.getByRole("textbox"), "M");
  await page.keyboard.type("obile looks good.");
  await page.keyboard.press("Enter");
  await page.getByText("Mobile looks good.").waitFor();
  await presses(page, button("Approve"), "Enter");
  await page.getByText(/approved revision 1/u).waitFor();
  await presses(page, button("Show the next on-call edit"), "Enter");
  await page.getByText(/Approval outdated/u).waitFor();
  await server.kill();
});

test("a packed review rejects an old approval form after a process kill", async () => {
  const cwd = await copiedReview("crash");
  const server = await start(cwd);
  const old = await openTab(server.url, 0);
  const second = await openTab(server.url, 1);
  onTestFinished(async () => {
    await Promise.all([old.close(), second.close()]);
  });
  await second.getByRole("button", { name: "Approve" }).click();
  await second.getByRole("button", { name: "Show the next on-call edit" }).click();
  await second.getByText(/Approval outdated/u).waitFor();
  await server.kill();

  const restarted = await start(cwd, new URL(server.url).port);
  await second.reload();
  await second.getByRole("button", { name: "Approve" }).waitFor();
  const submitted = old.waitForResponse((response) => response.request().method() === "POST");
  await old.getByRole("button", { name: "Approve" }).click();
  expect((await submitted).status()).toBe(409);
  await old.getByRole("link", { name: "Refresh review" }).click();
  await old.getByRole("button", { name: "Request changes" }).click();
  await old.getByText(/requested changes/u).waitFor();
  await second.reload();
  expect(await statusOf(second)).toContain("requested changes");
  await restarted.kill();
});

test.each(["Promise", "Effect"])("a copy of the %s starter runs with npm start", async (sdk) => {
  const cwd = sdk === "Promise" ? project : effectProject;
  const first = await start(cwd);

  const arriving = people[0]?.waitForEvent("response", (response) =>
    response.url().endsWith("/core.wasm"),
  );

  const ann = await openTab(first.url, 0);
  const core = await arriving;
  const takes = String(await core?.request().headerValue("accept-encoding"));

  expect(await core?.headerValue("content-encoding"), `for a browser that takes ${takes}`).toBe(
    takes.includes("br") ? "br" : "gzip",
  );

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
  const previous = await ann.locator("input").first().inputValue();
  await ann.locator("input").first().fill("Written without a server");
  await ann.locator("input").first().press("Enter");
  await ann.getByText("Kept on this device. No connection").waitFor();
  await ann.close();

  const second = await start(cwd, new URL(first.url).port);
  const cat = await openTab(second.url, 0);

  await expect.poll(() => cardsOf(cat)).toEqual(stopped);
  await cat.getByText(`Not saved: title Written without a server for "${previous}".`).waitFor();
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

test.each(["Promise", "Effect"])("the types of the copied %s starter fit", async (sdk) => {
  const cwd = sdk === "Promise" ? project : effectProject;

  expect(await readFile(join(cwd, "tsconfig.json"), "utf8")).not.toContain("../");
  expect(await run(join(root, "node_modules/.bin/tsc"), ["-p", "."], cwd)).toEqual({
    ...{ code: 0, output: "", problems: "" },
  });
});

test("only tracked files are copied from the starter folder", async () => {
  const scratch = await mkdtemp(join(tmpdir(), "sanguine-starter-files-"));

  try {
    await mkdir(join(scratch, "page"), { recursive: true });
    await writeFile(join(scratch, ".gitignore"), "ignored.txt\n");
    await writeFile(join(scratch, "tracked.txt"), "tracked\n");
    await writeFile(join(scratch, "page/card.ts"), "export const card = 1;\n");

    expect((await run("git", ["init", "--quiet"], scratch)).code).toBe(0);
    expect(
      (await run("git", ["add", ".gitignore", "tracked.txt", "page/card.ts"], scratch)).code,
    ).toBe(0);

    await writeFile(join(scratch, "ignored.txt"), "ignored\n");
    await writeFile(join(scratch, "untracked.txt"), "untracked\n");

    expect(await starterFiles(scratch)).toEqual([".gitignore", "page/card.ts", "tracked.txt"]);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
});

test("the starter guide links work outside the checkout", async () => {
  const guide = await readFile(join(project, "README.md"), "utf8");

  const targets = [...guide.matchAll(/\]\(([^)]+)\)/gu)].flatMap(([, target = ""]) => {
    const link = target.split("#")[0] ?? "";

    return link === "" || /^(?:https?:|mailto:)/u.test(link) ? [] : [link];
  });

  const missing: Array<string> = [];

  for (const target of new Set(targets)) {
    try {
      await access(join(project, target));
    } catch {
      missing.push(target);
    }
  }

  expect(missing, "relative links that leave the copied starter folder").toEqual([]);
});

test("two tabs of the copied starter see a week change, the planner and undo", async () => {
  await rm(join(project, ".sanguine"), { recursive: true, force: true });

  const guide = await readFile(join(project, "README.md"), "utf8");
  expect(guide).toContain("```sh\nnpm install\nnpm start\n```");
  expect(guide).toMatch(/Ctrl\+C.*`npm start`/u);
  const ready = 'Canvas "plan"';
  expect(guide).toContain(ready);

  const server = await start(project);
  const first = await openTab(server.url, 0);
  const second = await openTab(server.url, 0);

  onTestFinished(async () => {
    await Promise.all([first.close(), second.close()]);
  });

  const earlier = "Talk to five customers";
  const later = "Sketch the first screen";

  for (const tab of [first, second]) {
    await tab.getByRole("button", { name: "Add 12 cards" }).waitFor();
    expect(await cardsOf(tab)).toHaveLength(0);
  }

  await first.getByRole("button", { name: "Add 12 cards" }).click();
  await until(
    () => cardsOf(first).then((cards) => cards.length),
    (count) => count === 12,
    "first tab has 12 cards",
  );
  await until(
    () => cardsOf(second).then((cards) => cards.length),
    (count) => count === 12,
    "the same tab identity shows the cards",
  );

  const before = await cardsOf(first);
  const beforeSum = sumWeeks(before);

  expect(await weekOf(first, earlier)).toBe(1);
  expect(await weekOf(first, later)).toBe(2);
  await first.getByRole("button", { name: `One week later: ${earlier}` }).click();
  await expect.poll(() => statusOf(first)).toBe("Saved");
  expect(await weekOf(first, earlier)).toBe(2);
  await until(
    () => weekOf(second, earlier),
    (week) => week === 2,
    "the other tab sees the changed week",
  );

  const askButton = first.getByRole("button", { name: ask, exact: true });

  await askButton.click();
  await until(
    () => runOf(first),
    (line) => line.includes("12 cards. Finished"),
    "the planner finishes",
    30_000,
  );
  await until(
    () => runOf(second),
    (line) => line.includes("12 cards. Finished"),
    "the other tab sees the planner finish",
  );
  await until(
    () => cardsOf(first).then(sumWeeks),
    (sum) => sum === beforeSum + 13,
    "the planner moves all 12 cards",
  );
  const afterPlanner = await cardsOf(first);

  await until(
    () => cardsOf(second),
    (cards) => isDeepStrictEqual(cards, afterPlanner),
    "the other tab sees every planner move",
  );

  expect(await weekOf(second, earlier)).toBe(3);
  expect(await weekOf(second, later)).toBe(3);
  await second.getByRole("button", { name: `One week later: ${later}` }).click();
  await expect.poll(() => statusOf(second)).toBe("Saved");
  await until(
    () => weekOf(first, later),
    (week) => week === 4,
    "the first tab sees the later week",
  );

  for (const tab of [first, second]) {
    expect(await weekOf(tab, earlier)).toBe(3);
    expect(await weekOf(tab, later)).toBe(4);
  }

  await first.getByRole("button", { name: "Undo" }).click();

  const undone = await until(
    () => runOf(first),
    (line) => line.includes("Undone by you."),
    "the undo shows in the first tab",
  );

  await until(
    () => runOf(second),
    (line) => line === undone,
    "the undo shows in the other tab",
  );

  expect(undone).toContain("11 cards are back");
  expect(undone).toContain(`${later}: week 4, by you`);
  await until(
    () => weekOf(first, earlier),
    (week) => week === 2,
    "the undo keeps the earlier change",
  );
  await until(
    () => weekOf(second, earlier),
    (week) => week === 2,
    "the other tab keeps the earlier change",
  );
  await until(
    () => weekOf(first, later),
    (week) => week === 4,
    "the undo keeps the later change",
  );
  await until(
    () => weekOf(second, later),
    (week) => week === 4,
    "the other tab keeps the later change",
  );
  expect(await cardsOf(first)).toEqual(await cardsOf(second));
  expect(sumWeeks(await cardsOf(first))).toBe(beforeSum + 3);
  const saved = await cardsOf(first);
  expect(saved).toHaveLength(12);
  expect(await server.pressCtrlC()).toContain(ready);

  const viteReloads = [first, second].map((tab) => tab.waitForEvent("load", { timeout: 30_000 }));
  const [restarted] = await Promise.all([start(project, new URL(server.url).port), ...viteReloads]);
  const fresh = await browser.newContext();

  onTestFinished(() => fresh.close());
  const reopened = await fresh.newPage();

  expect(people.includes(reopened.context()), "restart uses a fresh profile").toBe(false);
  await reopened.goto(restarted.url);

  for (const tab of [first, second, reopened]) {
    await expect.poll(() => cardsOf(tab)).toEqual(saved);
    await expect.poll(() => runOf(tab)).toBe(undone);
  }

  await restarted.pressCtrlC();
});

test.each(starts)("two %s add one set of starter cards", async (mode) => {
  await rm(join(project, ".sanguine"), { recursive: true, force: true });
  const server = await start(project);

  const pages = await Promise.all(
    [0, mode === "offline tabs" ? 0 : 1].map((person) => openTab("about:blank", person)),
  );

  onTestFinished(async () => {
    await Promise.all(pages.map((page) => page.close()));
  });
  await startTogether(server.url, pages, 12, mode);
});

test("a kill in the middle of the agent's work loses no card and no title, and its work can be undone", async () => {
  await rm(join(project, ".sanguine"), { recursive: true, force: true });

  const first = await start(project, "0", [standingServer]);
  const ann = await openTab(first.url, 0);

  await ann.getByRole("button", { name: "Add 12 cards" }).click();
  await expect.poll(() => cardsOf(ann)).toHaveLength(12);

  const before = await cardsOf(ann);

  await ann.getByRole("button", { name: ask, exact: true }).click();
  await expect.poll(() => runOf(ann)).toBe(lineOf(`${moved} cards. Not finished Stop Undo`));
  await ann.locator("input").nth(2).fill("Saved before the kill");
  await ann.locator("input").nth(2).press("Enter");
  await expect.poll(() => statusOf(ann)).toBe("Saved");
  await first.kill();
  await ann.getByText("No connection").waitFor();
  await ann.locator("input").nth(8).fill("Written after the kill");
  await ann.locator("input").nth(8).press("Enter");
  await ann.getByText("Kept on this device. No connection").waitFor();

  const second = await start(project, new URL(first.url).port);

  await expect.poll(() => statusOf(ann), { timeout: 30_000 }).toBe("Saved");

  const bob = await openTab(second.url, 1);

  await expect.poll(() => cardsOf(bob)).toHaveLength(12);

  const after = await cardsOf(bob);
  const titles = ["Saved before the kill", "Written after the kill"];

  const byAnn = (cards: Array<string>) =>
    titles.map((title) => cards.filter((card) => card.startsWith(`${title}:`)).length);

  expect(byAnn(after), "each title of Ann, once").toEqual([1, 1]);
  expect(sumWeeks(after), "what the agent saved").toBe(sumWeeks(before) + moved);
  expect(await cardsOf(ann)).toEqual(after);
  expect(await ann.getByRole("alert").count()).toBe(0);
  expect(await runOf(bob), "nobody began again").toBe(
    lineOf(`${moved} cards. Not finished Stop Undo`),
  );

  await ann.getByRole("button", { name: `Undo: ${ask} (run 2)` }).click();
  await expect.poll(() => runOf(bob)).toBe(lineOf(`Undone by you. ${moved} cards are back`));

  const back = await cardsOf(bob);

  expect(byAnn(back)).toEqual([1, 1]);
  expect(sumWeeks(back)).toBe(sumWeeks(before));
  await ann.getByRole("button", { name: ask, exact: true }).click();
  await expect.poll(() => runOf(bob), { timeout: 30_000 }).toBe(lineOf("12 cards. Finished Undo"));
});

async function presses(page: Page, target: Locator, key: string): Promise<void> {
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

const focusOf = (page: Page): Promise<string> =>
  page.evaluate(() => {
    const focused = document.activeElement;

    return focused === null || focused === document.body
      ? "nothing"
      : (focused.getAttribute("aria-label") ?? focused.textContent);
  });

const button = (tab: Page, name: string) => tab.getByRole("button", { name, exact: true });

const appearance = (tab: Page, name: string) =>
  button(tab, name).evaluate((element) => {
    const style = getComputedStyle(element);

    return [style.color, style.backgroundColor, style.borderStyle];
  });

async function festival() {
  const source = join(root, "examples/page");
  const copy = await mkdtemp(join(folder, "festival-"));

  for (const file of await starterFiles(source)) {
    await cp(join(source, file), join(copy, file));
  }

  await install(copy);

  return copy;
}

test("two designers and the stylist share a packed festival page through a crash", async () => {
  const copy = await festival();
  const checked = await run(join(node, "bin/node"), [npm, "run", "check"], copy, settings());
  expect(checked, checked.output).toMatchObject({ code: 0 });
  const server = await start(copy, "0", [npm, "start"], 2);
  const [one, two] = server.urls;

  if (!one || !two || one === two) {
    throw new Error("Expected two designer addresses");
  }

  const ada = await openTab(one, 0);
  const bo = await openTab(two, 1);
  onTestFinished(async () => {
    await Promise.all([ada.close(), bo.close()]);
  });
  await bo.setViewportSize({ width: 375, height: 812 });
  await ada.getByText("Editing as Ada").waitFor();
  await bo.getByText("Editing as Bo").waitFor();
  await button(ada, "Create festival page").click();
  await button(bo, "Dune Choir").click();
  await button(bo, "Outline").click();
  await button(bo, "Iris").click();

  const plain = ["rgb(80, 48, 161)", "rgba(0, 0, 0, 0)", "none"];
  const outlined = ["rgb(80, 48, 161)", "rgba(0, 0, 0, 0)", "solid"];

  for (const tab of [ada, bo]) {
    await expect.poll(() => appearance(tab, "Dune Choir")).toEqual(outlined);
    await expect
      .poll(() => appearance(tab, "Glass Lake").then(([, fill]) => fill))
      .toBe("rgb(80, 48, 161)");
  }

  await button(ada, "Glass Lake").click();
  await button(ada, "Swap sets").click();
  await expect
    .poll(() =>
      button(bo, "Dune Choir").evaluate(
        (el) =>
          el.getBoundingClientRect().top <
          (document.querySelector('[aria-label="Glass Lake"]')?.getBoundingClientRect().top ?? 0),
      ),
    )
    .toBe(true);
  await button(ada, "Feature the opening set").click();
  await bo.getByText(/Stylist for Ada: finished/u).waitFor();

  for (const tab of [ada, bo]) {
    await expect
      .poll(() => appearance(tab, "Dune Choir").then(([, fill]) => fill))
      .toBe("rgb(80, 48, 161)");
    await expect.poll(() => appearance(tab, "Glass Lake")).toEqual(plain);
    expect(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }

  await server.kill();
  await ada.getByText("No connection").waitFor();
  await bo.getByText("No connection").waitFor();
  const restarted = await start(copy, "0", [npm, "start"], 2);
  const [, second] = restarted.urls;

  if (!second) {
    throw new Error("Missing Bo’s editor after restart");
  }

  await Promise.all([ada.goto(restarted.url), bo.goto(second)]);
  await bo.getByText("Editing as Bo").waitFor();
  await ada.getByText("Editing as Ada").waitFor();

  for (const tab of [ada, bo]) {
    await tab.getByText(/Stylist for Ada: finished/u).waitFor();
    expect(await appearance(tab, "Glass Lake")).toEqual(plain);
    expect((await appearance(tab, "Dune Choir"))[1]).toBe("rgb(80, 48, 161)");
  }

  await button(bo, "Glass Lake").click();
  await button(bo, "Outline").click();
  await expect.poll(() => appearance(ada, "Glass Lake")).toEqual(outlined);
  await ada.getByRole("button", { name: /^Undo run /u }).click();

  for (const tab of [ada, bo]) {
    await tab.getByText(/Stylist for Ada: undone/u).waitFor();
    await tab.getByText("Later changes kept: 1").waitFor();
    expect(await appearance(tab, "Glass Lake")).toEqual(outlined);
    expect(await appearance(tab, "Dune Choir")).toEqual(outlined);
  }
});

test("a designer can create and style a packed festival page with the keyboard", async ({
  skip,
}) => {
  skip(process.platform === "darwin" && browserName() === "webkit", "Tab skips buttons there");
  const server = await start(await festival());
  const ada = await openTab(server.url, 0);
  onTestFinished(() => ada.close());
  await button(ada, "Create festival page").waitFor();
  await presses(ada, button(ada, "Create festival page"), "Enter");
  const set = button(ada, "Dune Choir");
  await set.waitFor();
  await presses(ada, set, "Enter");
  await expect.poll(() => set.getAttribute("aria-pressed")).toBe("true");

  const ring = () =>
    set.evaluate((element) => Number.parseFloat(getComputedStyle(element).outlineWidth));

  const focused = await ring();
  await presses(ada, ada.getByRole("textbox", { name: "Artist" }), "ControlOrMeta+A");
  expect(focused, "keyboard focus has a thicker ring than selection alone").toBeGreaterThan(
    await ring(),
  );
  await ada.keyboard.type("Blue Hour");
  await ada.keyboard.press("Enter");
  await presses(ada, button(ada, "Outline"), "Space");
  await presses(ada, button(ada, "Iris"), "Enter");
  await expect
    .poll(() => appearance(ada, "Blue Hour"))
    .toEqual(["rgb(80, 48, 161)", "rgba(0, 0, 0, 0)", "solid"]);
  await presses(ada, button(ada, "Swap sets"), "Space");
  await presses(ada, button(ada, "Feature the opening set"), "Enter");
  await ada.getByText(/Stylist for Ada: finished/u).waitFor();
  expect((await appearance(ada, "Blue Hour"))[1]).toBe("rgb(80, 48, 161)");
});

test("a person with only a keyboard can do all of it", async ({ skip }) => {
  skip(process.platform === "darwin" && browserName() === "webkit", "Tab skips buttons there");
  await rm(join(project, ".sanguine"), { recursive: true, force: true });

  const server = await start(project, "0", [standingServer]);
  const page = await openTab(server.url, 0);
  const button = (name: string) => page.getByRole("button", { name, exact: true });

  await button("Add 12 cards").waitFor();
  await presses(page, button("Add 12 cards"), "Enter");
  await expect.poll(() => cardsOf(page)).toHaveLength(12);
  expect(await focusOf(page)).toBe("Plan");
  await presses(page, button(ask), "Space");
  await expect.poll(() => runOf(page)).toBe(lineOf(`${moved} cards. Not finished Stop Undo`));
  expect(await focusOf(page)).toBe(ask);
  await presses(page, button(`Stop: ${ask} (run 2)`), "Enter");
  await expect.poll(() => runOf(page)).toBe(lineOf(`${moved} cards. Stopped by you Undo`));
  expect(await focusOf(page)).toContain(ask);
  await presses(page, button(`Undo: ${ask} (run 2)`), "Enter");
  await expect.poll(() => runOf(page)).toBe(lineOf(`Undone by you. ${moved} cards are back`));
  expect(await focusOf(page)).toContain(ask);

  const card = page.locator("article").nth(5);
  const before = await card.locator("input").inputValue();
  const title = card.getByRole("textbox", { name: `Title of ${before}` });

  await presses(page, title, "ControlOrMeta+A");
  await page.keyboard.type("Only with keys");
  await page.keyboard.press("Enter");
  await expect.poll(() => cardsOf(page)).toContainEqual(expect.stringMatching(/^Only with keys/u));
  expect(await focusOf(page), "after Enter in a title").toBe("Title of Only with keys");

  const titleInput = card.locator("input");

  await titleInput.fill("Throw this away");
  await titleInput.press("Escape");
  await expect.poll(() => titleInput.inputValue()).toBe("Only with keys");
  expect(await focusOf(page), "after Escape in a title").toBe("Title of Only with keys");

  await titleInput.fill("Composing");
  await titleInput.evaluate((element) => {
    element.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true }),
    );
    element.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, isComposing: true }),
    );
  });
  expect(await titleInput.inputValue()).toBe("Composing");
  await titleInput.press("Escape");
  await expect.poll(() => titleInput.inputValue()).toBe("Only with keys");

  await titleInput.fill("   ");
  await titleInput.press("Enter");
  await expect.poll(() => titleInput.inputValue()).toBe("Only with keys");
  expect(await cardsOf(page)).toContainEqual(expect.stringMatching(/^Only with keys/u));

  const [earlier, later] = ["One week earlier", "One week later"].map((name) =>
    card.getByRole("button", { name: `${name}: Only with keys` }),
  );

  if (earlier === undefined || later === undefined) {
    throw new Error("the card has no buttons");
  }

  const week = async () =>
    Number(/\d+/u.exec((await card.locator("span").textContent()) ?? "")?.[0]);

  expect(await week()).toBe(3);

  for (let now = 3; now > 1; now -= 1) {
    await presses(page, earlier, "Enter");
    await expect.poll(week).toBe(now - 1);
  }

  expect(await focusOf(page), "on a button that can do no more").toBe(
    "One week earlier: Only with keys",
  );
  await presses(page, later, "Space");
  await expect.poll(week).toBe(2);
  await expect.poll(() => statusOf(page)).toBe("Saved");
});

const refusal =
  "This page has too many changes that are not saved yet. Wait until they are saved, or drop some of them. Then make this change again.";

test("a refused festival page title survives selecting a different component on blur", async () => {
  const server = await start(await festival());
  const ada = await openTab(server.url, 0);
  onTestFinished(() => ada.close());
  await button(ada, "Create festival page").click();
  const banner = ada.getByRole("textbox", { name: "Festival name" });

  await banner.evaluate((input) => input.removeAttribute("maxlength"));
  await banner.fill("x".repeat(600_000));
  await banner.press("Enter");
  await ada.locator(".unsaved").first().waitFor();

  await button(ada, "Glass Lake").click();
  const artist = ada.getByRole("textbox", { name: "Artist" });
  const draft = "  Blue Hour  ";
  await artist.fill(draft);
  await button(ada, "Dune Choir").click();
  await ada.getByRole("alert").filter({ hasText: refusal }).waitFor();
  expect(await artist.inputValue()).toBe("Dune Choir");
  await button(ada, "Glass Lake").click();
  expect(await artist.inputValue()).toBe(draft);
  await ada.getByText("Unsaved name. Press Enter to retry or Escape to discard.").waitFor();
  await ada.getByRole("button", { name: /^Drop it:/u }).click();
  await expect.poll(() => ada.locator(".unsaved").count()).toBe(0);
  await artist.press("Enter");
  await button(ada, "Blue Hour").waitFor();
  await expect.poll(() => statusOf(ada)).toBe("Saved");
});

test("a refused week and title say why, keep the raw draft, and stay off the cards", async () => {
  await rm(join(project, ".sanguine"), { recursive: true, force: true });

  const server = await start(project);
  const ann = await openTab(server.url, 0);

  await ann.getByRole("button", { name: "Add 12 cards" }).click();
  await expect.poll(() => cardsOf(ann)).toHaveLength(12);
  await expect.poll(() => statusOf(ann)).toBe("Saved");

  const filler = ann.getByLabel("Title of Open it to everybody", { exact: true });

  await filler.fill("x".repeat(600_000));
  await filler.press("Enter");
  await ann.locator(".unsaved").first().waitFor();

  const earlier = ann.getByRole("button", {
    name: "One week earlier: Sketch the first screen",
  });

  await earlier.click();
  await ann.getByRole("alert").filter({ hasText: refusal }).waitFor();
  expect(await ann.locator("article", { has: earlier }).locator(".week span").textContent()).toBe(
    "Week 2",
  );
  expect(await earlier.evaluate((element) => element === document.activeElement)).toBe(true);
  expect(await ann.locator("article [role=alert]").count()).toBe(0);

  const titleInput = ann.getByLabel("Title of Write down their needs", { exact: true });
  const draft = "  A title that cannot be saved  ";

  await titleInput.fill(draft);
  await titleInput.press("Enter");
  await expect.poll(() => titleInput.inputValue()).toBe(draft);
  await expect.poll(() => ann.getByRole("alert").filter({ hasText: refusal }).count()).toBe(1);
  expect(await titleInput.evaluate((element) => element === document.activeElement)).toBe(true);
  expect(await ann.locator("article [role=alert]").count()).toBe(0);
  await ann.getByRole("button", { name: /^Drop it:/u }).click();
  await expect.poll(() => ann.locator(".unsaved").count()).toBe(0);
  await titleInput.focus();
  await titleInput.press("Tab");
  expect(await titleInput.inputValue(), "leaving the restored draft does not send it").toBe(draft);
  await titleInput.press("Enter");
  await ann.getByLabel(`Title of ${draft.trim()}`, { exact: true }).waitFor();
  await expect.poll(() => statusOf(ann)).toBe("Saved");
});

test("a refused add says why, stays off the cards, and keeps the heading focused", async () => {
  await rm(join(project, ".sanguine"), { recursive: true, force: true });

  const first = await start(project);
  const ann = await openTab(first.url, 0);

  await ann.getByRole("button", { name: "Add 12 cards" }).click();
  await expect.poll(() => cardsOf(ann)).toHaveLength(12);
  await expect.poll(() => statusOf(ann)).toBe("Saved");
  await first.kill();
  await ann.getByText("No connection").waitFor();

  await fillPage(ann, "plan");

  await ann.close();
  await rm(join(project, ".sanguine"), { recursive: true, force: true });

  const second = await start(project, new URL(first.url).port);
  const fresh = await openTab(second.url, 0);

  await fresh.locator(".unsaved").first().waitFor();
  await fresh.getByRole("button", { name: "Add 12 cards" }).click();
  await fresh.getByRole("alert").filter({ hasText: refusal }).waitFor();
  expect(await cardsOf(fresh)).toHaveLength(0);
  expect(await fresh.locator("h1").evaluate((element) => element === document.activeElement)).toBe(
    true,
  );
});
