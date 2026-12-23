import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { type Checkout, thisCheckout } from "./checkout.ts";
import { exit, runMain } from "./exit.ts";
import { askHealth, isRunning, labAddress, readRecord } from "./lab-process.ts";
import { checkNode, comparePnpm, type Finding } from "./prerequisites.ts";
import { currentPlatform, type Tool, toolEnvironment, toolFolder, tools } from "./toolchain.ts";

const run = promisify(execFile);
const setupFix = "Run: pnpm run setup";

async function readVersionOf(file: string, root: string): Promise<string | undefined> {
  try {
    const { stdout, stderr } = await run(file, ["--version"], {
      env: { ...process.env, ...toolEnvironment(root) },
      timeout: 30_000,
    });

    return `${stdout}${stderr}`.trim().split("\n")[0] ?? "";
  } catch {
    return undefined;
  }
}

async function checkPnpm(root: string): Promise<Finding> {
  return comparePnpm(
    await readVersionOf("pnpm", root),
    await readFile(join(root, "package.json"), "utf8"),
  );
}

async function checkTool(root: string, tool: Tool): Promise<Array<Finding>> {
  return Promise.all(
    tool.programs.map(async ({ path, reports }): Promise<Finding> => {
      const file = join(toolFolder(root, tool), path);
      const name = path.split("/").at(-1) ?? path;

      if (!existsSync(file)) {
        return {
          tag: "wrong",
          name,
          problem: `missing, need ${tool.name} ${tool.version}`,
          fix: setupFix,
        };
      }

      const version = await readVersionOf(file, root);

      return version?.includes(reports) === true
        ? { tag: "right", name, version }
        : {
            tag: "wrong",
            name,
            problem: `${file} answered "${version ?? "nothing"}", need "${reports.trim()}"`,
            fix: `Delete ${toolFolder(root, tool)}, then run: pnpm run setup`,
          };
    }),
  );
}

function checkPackages(root: string): Finding {
  return existsSync(join(root, "node_modules/.modules.yaml"))
    ? { tag: "right", name: "npm packages", version: "installed" }
    : { tag: "wrong", name: "npm packages", problem: "not installed", fix: "Run: pnpm install" };
}

async function checkBrowser(root: string): Promise<Finding> {
  const name = "chromium";

  try {
    const { stdout } = await run(process.execPath, [join(root, "tools/browser.ts")], {
      timeout: 30_000,
    });

    return { tag: "right", name, version: stdout.trim() };
  } catch {
    return {
      tag: "wrong",
      name,
      problem: "it does not start",
      fix: `${setupFix}. If that does not help on Linux, it misses system packages. Run: pnpm exec playwright install-deps chromium`,
    };
  }
}

async function checkLab(checkout: Checkout): Promise<Finding> {
  const name = "lab";
  const fix = "Run: pnpm run teardown";
  const record = await readRecord(checkout);

  if (record === undefined) {
    return { tag: "right", name, version: `stopped, its address is ${labAddress(checkout.port)}` };
  }

  if (!(await isRunning(record))) {
    return { tag: "wrong", name, problem: "it stopped without cleaning up", fix };
  }

  return (await askHealth(record.port)) === checkout.id
    ? { tag: "right", name, version: `running at ${labAddress(record.port)}` }
    : { tag: "wrong", name, problem: `${labAddress(record.port)} does not answer`, fix };
}

await runMain(async () => {
  const checkout = thisCheckout();

  currentPlatform();

  const findings = [
    await checkNode(checkout.root),
    await checkPnpm(checkout.root),
    checkPackages(checkout.root),
    ...(
      await Promise.all(Object.values(tools).map((tool) => checkTool(checkout.root, tool)))
    ).flat(),
    await checkBrowser(checkout.root),
    await checkLab(checkout),
  ];

  for (const finding of findings) {
    if (finding.tag === "right") {
      console.log(`ok     ${finding.name}: ${finding.version}`);
    } else {
      console.error(`WRONG  ${finding.name}: ${finding.problem}. ${finding.fix}`);
    }
  }

  return findings.every(({ tag }) => tag === "right") ? exit.ok : exit.failed;
});
