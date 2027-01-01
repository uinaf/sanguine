import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";

import { expect, onTestFinished, test } from "vite-plus/test";

import { root } from "../../built.ts";
import { run } from "../src/run.ts";
import {
  ask,
  browser,
  cardsOf,
  effectProject,
  leaveUnreadable,
  openTab,
  people,
  project,
  runOf,
  setupStarter,
  start,
  starterFiles,
  statusOf,
  sumWeeks,
  until,
  weekOf,
} from "./starter-harness.ts";

setupStarter();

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
  await bob.getByText("Its changes to 12 cards are undone").waitFor();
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

test("a page whose closed tab is slow to read says so, and shows its edits when the read answers", async () => {
  await rm(join(project, ".sanguine"), { recursive: true, force: true });

  const first = await start(project);
  const context = await browser.newContext();

  onTestFinished(() => context.close());

  const ann = await context.newPage();

  onTestFinished(() => ann.close());
  await ann.goto(first.url);
  await ann.getByRole("button", { name: "Add 12 cards" }).click();
  await expect.poll(() => cardsOf(ann)).toHaveLength(12);
  await expect.poll(() => statusOf(ann)).toBe("Saved");
  await first.kill();
  await ann.getByText("No connection").waitFor();
  await ann.locator("input").first().fill("Closed tab edit");
  await ann.locator("input").first().press("Enter");
  await ann.getByText("Kept on this device. No connection").waitFor();

  const record = await ann.evaluate(() => sessionStorage.getItem("sanguine plan"));

  expect(record).not.toBeNull();
  await ann.close();

  const second = await start(project, new URL(first.url).port);
  const fresh = await context.newPage();
  const errors: Array<string> = [];

  fresh.on("pageerror", (error) => errors.push(error.message));
  await fresh.addInitScript(
    ({ name }) => {
      const get = IDBObjectStore.prototype.get;
      const { promise, resolve } = Promise.withResolvers<void>();
      let isHeld = true;

      addEventListener(
        "release closed tab gets",
        () => {
          isHeld = false;
          resolve();
        },
        { once: true },
      );

      IDBObjectStore.prototype.get = function (key) {
        const request = get.call(this, key);

        if (key !== name && key !== `steps of ${name}`) {
          return request;
        }

        const add = (
          type: string,
          listener: EventListenerOrEventListenerObject | null,
          options?: boolean | AddEventListenerOptions,
        ) => {
          EventTarget.prototype.addEventListener.call(request, type, listener, options);
        };

        Object.defineProperty(request, "addEventListener", {
          configurable: true,
          value(
            type: string,
            listener: EventListenerOrEventListenerObject | null,
            options?: boolean | AddEventListenerOptions,
          ) {
            if (type !== "success" || !isHeld || listener === null) {
              add(type, listener, options);

              return;
            }

            add(
              type,
              (event: Event) => {
                void promise.then(() => {
                  if ("handleEvent" in listener) {
                    listener.handleEvent(event);
                  } else {
                    listener(event);
                  }
                });
              },
              options,
            );
          },
        });

        return request;
      };
    },
    { name: record ?? "" },
  );
  await fresh.goto(second.url);

  const heldUp = "Another tab of this page holds up this browser. Close it, or open it again";

  await expect.poll(() => statusOf(fresh), { timeout: 15_000 }).toBe(heldUp);
  expect(await fresh.locator(".unsaved").count(), "while the closed tab is hidden").toBe(0);
  await fresh.evaluate(() => {
    dispatchEvent(new Event("release closed tab gets"));
  });
  await expect.poll(() => fresh.locator(".unsaved").count(), { timeout: 15_000 }).toBe(1);
  expect(errors.join("\n")).toContain("the device takes too long to answer");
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

  expect(undone).toContain("Its changes to 11 cards are undone");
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
