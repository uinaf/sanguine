import { cp, rm } from "node:fs/promises";
import { join } from "node:path";

import { build, preview } from "vite";
import { expect, onTestFinished, test } from "vite-plus/test";

import { root } from "../../built.ts";
import { starts, startTogether } from "../../start-together.ts";
import { run } from "../src/run.ts";
import {
  checkClosedPaper,
  drawAlone,
  drawTogether,
  recover,
  switchWhileDrawing,
  watchDrawing,
} from "./editor-app/test/journey.ts";
import {
  browser,
  copiedReview,
  folder,
  install,
  node,
  npm,
  openTab,
  people,
  presses,
  project,
  settings,
  setupStarter,
  start,
  starterFiles,
  statusOf,
} from "./starter-harness.ts";

setupStarter({ effect: false });

test("a clean React app draws locally and shares drawing and card rooms from the same packed editor", async () => {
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
  const boardUrl = `${server.url}/?board=plan`;

  try {
    const board = await browser.newPage();
    const boardOther = await browser.newPage();

    try {
      await board.goto(boardUrl);
      await board.getByRole("button", { name: "Add card", exact: true }).click();
      await board.getByRole("article", { name: "Card 1", exact: true }).waitFor();
      await expect.poll(() => board.locator(".sanguine-status").textContent()).toBe("Saved");
      await boardOther.goto(boardUrl);
      await boardOther.getByRole("article", { name: "Card 1", exact: true }).waitFor();
    } finally {
      await Promise.all([board.close(), boardOther.close()]);
    }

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
