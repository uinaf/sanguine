import { thisCheckout } from "./checkout.ts";
import { exit, runMain } from "./exit.ts";
import { install, installBrowser, removeOldVersions } from "./install.ts";
import { checkNode } from "./prerequisites.ts";
import { currentPlatform, tools } from "./toolchain.ts";

await runMain(async () => {
  const { root } = thisCheckout();
  const platform = currentPlatform();
  const node = await checkNode(root);

  if (node.tag === "wrong") {
    console.error(`${node.name}: ${node.problem}. ${node.fix}`);

    return exit.failed;
  }

  await Promise.all(Object.values(tools).map((tool) => install(root, tool, platform)));
  await removeOldVersions(root, platform);
  await installBrowser(root);
  console.log("Setup is complete");

  return exit.ok;
});
