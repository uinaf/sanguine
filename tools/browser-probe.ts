import { createRequire } from "node:module";

import { array, object, optional, parse, string } from "valibot";

import { browserName, pinnedName } from "./browser.ts";
import { launchBrowser } from "./launch.ts";

const Pinned = object({
  browsers: array(object({ name: string(), browserVersion: optional(string()) })),
});

const fromPlaywright = createRequire(createRequire(import.meta.url).resolve("playwright"));
const core = createRequire(fromPlaywright.resolve("playwright-core/package.json"));
const { browsers } = parse(Pinned, core("./browsers.json"));
const pinned = browsers.find(({ name }) => name === pinnedName(browserName()))?.browserVersion;
const browser = await launchBrowser();
const version = browser.version();

await browser.close();

if (version === pinned) {
  console.log(version);
} else {
  console.error(`it is version ${version}, need ${pinned}`);
  process.exitCode = 1;
}
