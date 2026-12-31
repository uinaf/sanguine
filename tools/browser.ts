import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { promisify } from "node:util";

import { CouldNotRun } from "./exit.ts";
import type { Finding } from "./prerequisites.ts";

const run = promisify(execFile);
const startLimitMs = 60_000;

const browsers = {
  chromium: { pinned: "chromium-headless-shell", install: ["--only-shell", "chromium"] },
  firefox: { pinned: "firefox", install: ["firefox"] },
  webkit: { pinned: "webkit", install: ["webkit"] },
} as const;

export type BrowserName = keyof typeof browsers;

const isBrowser = (name: string): name is BrowserName => Object.hasOwn(browsers, name);

/** The browser that the tests start. `SANGUINE_BROWSER` names another one than Chromium. */
export function browserName(): BrowserName {
  const name = process.env["SANGUINE_BROWSER"] ?? "chromium";

  if (!isBrowser(name)) {
    throw new CouldNotRun(
      `SANGUINE_BROWSER is "${name}". It can be ${Object.keys(browsers).join(", ")}`,
    );
  }

  return name;
}

export const pinnedName = (name: BrowserName): string => browsers[name].pinned;

const wrong = /^it is version .+$/mu;
const missingPackage = /loading shared libraries: (?<library>[^\s:]+)|missing dependencies/u;

export async function checkBrowser(root: string, name = browserName()): Promise<Finding> {
  try {
    const { stdout } = await run(process.execPath, [join(root, "tools/browser-probe.ts")], {
      env: { ...process.env, SANGUINE_BROWSER: name },
      timeout: startLimitMs,
    });

    return { tag: "right", name, version: stdout.trim() };
  } catch (error) {
    const said = error instanceof Error && "stderr" in error ? String(error.stderr) : "";
    const missing = missingPackage.exec(said);

    return missing === null
      ? {
          tag: "wrong",
          name,
          problem: wrong.exec(said)?.[0] ?? "it does not start",
          fix: "Run: pnpm run setup",
        }
      : {
          tag: "wrong",
          name,
          problem: `the system misses a package that it needs (${missing.groups?.["library"] ?? "Playwright names it"})`,
          fix: `Run: pnpm exec playwright install-deps ${name}`,
        };
  }
}

async function installBrowser(root: string): Promise<void> {
  const name = browserName();

  try {
    const child = spawn(
      process.execPath,
      [
        join(root, "node_modules/playwright/cli.js"),
        ...["install", "--force", ...browsers[name].install],
      ],
      { stdio: "inherit" },
    );

    await once(child, "close");

    if (child.exitCode !== 0) {
      throw new Error(`Playwright installer ended with ${child.signalCode ?? child.exitCode}`);
    }
  } catch (error) {
    throw new CouldNotRun(`could not install ${name} for the browser tests, see the lines above`, {
      cause: error,
    });
  }
}

export async function repairBrowser(root: string): Promise<Finding> {
  const before = await checkBrowser(root);

  if (before.tag === "right" || !before.fix.endsWith("setup")) {
    return before;
  }

  await installBrowser(root);

  return checkBrowser(root);
}
