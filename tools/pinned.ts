import { endLike, findProgram, runBlood, runProgram } from "./blood.ts";
import { thisCheckout } from "./checkout.ts";
import { CouldNotRun, runMain } from "./exit.ts";
import { toolEnvironment, tools } from "./toolchain.ts";

await runMain(async () => {
  const [name = "", ...args] = process.argv.slice(2);
  const { root } = thisCheckout();

  switch (name) {
    case "blood":
      return endLike(await runBlood(args));
    case "actionlint":
    case "zizmor":
      return endLike(
        await runProgram(findProgram(root, tools[name], name), args, {
          env: { ...process.env, ...toolEnvironment(root) },
          needsPlace: false,
        }),
      );
    default:
      throw new CouldNotRun(`unknown tool "${name}". Use blood, actionlint, zizmor`);
  }
});
