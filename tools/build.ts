import { endLike } from "./blood.ts";
import { compilerPackages } from "./blood-lint/parser/build.ts";
import { build, type Name, recipes } from "./built.ts";
import { CouldNotRun, runMain } from "./exit.ts";

const isName = (name: string): name is Name => Object.hasOwn(recipes, name);

await runMain(async () => {
  const [name = "", ...others] = process.argv.slice(2);

  if (!isName(name) || others.length > 0) {
    throw new CouldNotRun(
      `use: node tools/build.ts NAME, with one of ${Object.keys(recipes).join(", ")}`,
    );
  }

  return endLike(await build(name, name === "parser" ? compilerPackages : undefined));
});
