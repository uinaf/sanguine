import { execFile, execFileSync } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";

import { CouldNotRun } from "./exit.ts";
import type { Finding } from "./prerequisites.ts";

const run = promisify(execFile);
const startLimitMs = 60_000;

const wrong = /^it is version .+$/mu;
const missingPackage = /loading shared libraries: (?<library>[^\s:]+)|missing dependencies/u;

export async function checkBrowser(root: string): Promise<Finding> {
  const name = "chromium";

  try {
    const { stdout } = await run(process.execPath, [join(root, "tools/browser-probe.ts")], {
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
          fix: "Run: pnpm exec playwright install-deps chromium",
        };
  }
}

function installBrowser(root: string): void {
  try {
    execFileSync(
      process.execPath,
      [
        join(root, "node_modules/playwright/cli.js"),
        ...["install", "--force", "--only-shell", "chromium"],
      ],
      { stdio: "inherit" },
    );
  } catch (error) {
    throw new CouldNotRun("could not install Chromium for the browser tests, see the lines above", {
      cause: error,
    });
  }
}

export async function repairBrowser(root: string): Promise<Finding> {
  const before = await checkBrowser(root);

  if (before.tag === "right" || !before.fix.endsWith("setup")) {
    return before;
  }

  installBrowser(root);

  return checkBrowser(root);
}
