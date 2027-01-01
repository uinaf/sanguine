import { archivesFolder, removeUnused } from "./archives.ts";
import { repairBrowser } from "./browser.ts";
import { thisCheckout } from "./checkout.ts";
import { CouldNotRun, exit, runMain } from "./exit.ts";
import { install, installSource, removeOldVersions } from "./install.ts";
import { checkNode } from "./prerequisites.ts";
import { currentPlatform, tools } from "./toolchain.ts";

const usage = `Run: pnpm run setup, or: node tools/setup.ts --build, --runtime or --workflows
By default it installs everything that verify needs. --build installs the compiler and SDK.
--runtime installs the browser, Postgres and workerd for tests that use the built core.
--workflows installs what checks the workflows.`;

await runMain(async () => {
  const args = process.argv.slice(2);
  const isForBuild = args.join(" ") === "--build";
  const runtime = args.join(" ") === "--runtime";
  const workflows = args.join(" ") === "--workflows";

  if (args.length > 0 && !isForBuild && !runtime && !workflows) {
    throw new CouldNotRun(`${args.join(" ")} is unknown. ${usage}`);
  }

  const { root } = thisCheckout();
  const platform = currentPlatform();
  const archives = archivesFolder(root);
  const node = await checkNode(root);

  if (node.tag === "wrong") {
    console.error(`${node.name}: ${node.problem}. ${node.fix}`);

    return exit.failed;
  }

  if (isForBuild) {
    await Promise.all(
      [tools.blood, tools.wasi].map((tool) => install(root, tool, platform, archives)),
    );
    await Promise.all([removeOldVersions(root, platform), removeUnused(archives)]);

    return exit.ok;
  }

  if (workflows) {
    await Promise.all(
      [tools.arbitre, tools.zizmor].map((tool) => install(root, tool, platform, archives)),
    );

    return exit.ok;
  }

  const needed = runtime
    ? [tools.postgres, tools.oldestPostgres, tools.workerd]
    : Object.values(tools);

  const [browser] = await Promise.all([
    repairBrowser(root).catch((cause: unknown) => ({ tag: "failed" as const, cause })),
    ...needed.map((tool) => install(root, tool, platform, archives)),
    ...(runtime ? [] : [installSource(root, archives)]),
  ]);

  if (!runtime) {
    await Promise.all([removeOldVersions(root, platform), removeUnused(archives)]);
  }

  if (browser.tag === "failed") {
    throw browser.cause;
  }

  if (browser.tag === "wrong") {
    console.error(`${browser.name}: ${browser.problem}. ${browser.fix}`);

    return exit.failed;
  }

  console.log("Setup is complete");

  return exit.ok;
});
