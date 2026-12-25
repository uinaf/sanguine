import { startApp } from "@sanguine.build/testing";
import { expect, onTestFinished, test } from "vite-plus/test";

import { launchBrowser } from "../../../tools/launch.ts";

test.each(["server.ts", "effect/server.ts"])("the page of %s logs no error", async (program) => {
  const app = await startApp(new URL(`../${program}`, import.meta.url));

  onTestFinished(() => app[Symbol.asyncDispose]());

  const browser = await launchBrowser();

  onTestFinished(() => browser.close());

  const page = await browser.newPage();
  const errors: Array<string> = [];

  page.on("pageerror", ({ message }) => errors.push(message));
  page.on("console", (line) => {
    if (line.type() === "error") {
      errors.push(line.text());
    }
  });
  await page.goto(app.url);
  await page.getByRole("button", { name: "Add 40 cards" }).click();
  await page.getByText("Move every task one week later").waitFor();
  await page.waitForLoadState("networkidle");
  expect(errors).toEqual([]);
});
