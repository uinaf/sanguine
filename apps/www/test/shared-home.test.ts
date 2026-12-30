import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, onTestFinished, test } from "vite-plus/test";

import { launchBrowser } from "../../../tools/launch.ts";
import { assertionFor, openRestricted, signedIn } from "./restricted-host.ts";
import { eraseTogether, sharedHome } from "./shared-home.ts";

test("the built homepage shares unfinished ink and keeps a visitor’s move in SQLite", async () => {
  const cwd = join(import.meta.dirname, "..");
  const folder = await mkdtemp(join(cwd, ".shared-"));
  onTestFinished(() => rm(folder, { recursive: true, force: true }));
  await promisify(execFile)(join(cwd, "node_modules/.bin/astro"), ["build", "--outDir", folder], {
    cwd,
    env: { ...process.env, SANGUINE_CANVAS_MODE: "restricted" },
  });

  const host = await openRestricted(undefined, folder);
  const browser = await launchBrowser();
  onTestFinished(() => browser.close());

  async function visit(email: string, width: number) {
    const context = await browser.newContext({
      ignoreHTTPSErrors: true,
      viewport: { width, height: 844 },
      hasTouch: width === 390,
    });

    await context.addCookies([signedIn(host.origin, assertionFor(email))]);
    const page = await context.newPage();
    page.setDefaultTimeout(15_000);
    expect((await page.goto(host.origin))?.status()).toBe(200);

    return page;
  }

  const desktop = await visit("ann@example.org", 1280);
  const phone = await visit("ben@example.org", 390);

  if (browser.browserType().name() === "chromium") {
    await desktop.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await desktop.bringToFront();
    await desktop.locator("#share").click();
    expect(await desktop.evaluate(() => navigator.clipboard.readText())).toBe(`${host.origin}/`);
  }

  await sharedHome(desktop, phone, async () => {
    await host.kill();
    await host.start();

    return visit("ann@example.org", 900);
  });

  await host.kill();
  await desktop.locator("#save").filter({ hasText: "Offline" }).waitFor();
  await desktop.mouse.move(450, 480);
  await desktop.mouse.down();
  await desktop.mouse.move(630, 530, { steps: 8 });
  await desktop.mouse.up();
  await desktop.locator("[data-mark]").nth(1).waitFor();
  await desktop.locator("#save").filter({ hasText: "Offline · On device" }).waitFor();
  const profile = desktop.context();
  await desktop.close();
  await host.start();
  const back = await profile.newPage();
  await back.goto(host.origin);
  await back.locator("#controls:not([inert])").waitFor({ state: "attached" });
  await expect
    .poll(() => back.locator("#recovery, #save").allTextContents())
    .toContainEqual(expect.stringMatching(/never sent/u));
  expect(await phone.locator("[data-mark]").count()).toBe(1);
  await back.getByRole("button", { name: "Send now" }).click();
  await phone.locator("[data-mark]").nth(1).waitFor();
  await back
    .locator("#save")
    .filter({ hasText: /^Saved$/u })
    .waitFor();
  await phone.reload();
  await phone
    .locator("#save")
    .filter({ hasText: /^Saved$/u })
    .waitFor();
  expect(await phone.locator("[data-mark]").count()).toBe(2);

  await eraseTogether(await visit("ann@example.org", 1280), phone, host);

  const profileCookie =
    (await profile.cookies(host.origin)).find(
      (cookie) => cookie.name === "__Host-sanguine-profile",
    ) ?? expect.fail("missing profile");

  await back.route("**/profile/pass", async (route) => {
    const exp = Math.floor(Date.now() / 1000) - 1;
    const signed = assertionFor("ann@example.org", { exp, iat: exp - 60, nbf: exp - 60 });

    const answer = await host.ask("/profile/pass", {
      method: "POST",
      signed,
      cookie: `${profileCookie.name}=${profileCookie.value}`,
      headers: { Origin: host.origin },
    });

    expect(answer.status).toBe(403);
    await route.fulfill({
      status: answer.status ?? expect.fail("missing status"),
      body: answer.text,
    });
  });
  await back.reload();
  await expect
    .poll(() => back.locator("#save").innerText(), { timeout: 5000 })
    .toBe("Access denied · Reload to sign in");
  expect(await back.locator("#controls[inert]").count()).toBe(1);

  await phone.route("**/profile/pass", (route) =>
    route.fulfill({
      status: route.request().headers()["x-requested-with"] === "XMLHttpRequest" ? 401 : 503,
    }),
  );
  await phone.reload();
  await expect
    .poll(() => phone.locator("#save").innerText(), { timeout: 5000 })
    .toBe("Reload to sign in");
  expect(await phone.locator("#controls[inert]").count()).toBe(1);
}, 120_000);
