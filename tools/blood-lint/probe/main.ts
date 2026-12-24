import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

import { CouldNotRun, exit, runMain } from "../../exit.ts";
import { type Outcome, runCases } from "../search/compile.ts";

const examples = join(import.meta.dirname, "../examples");
const heading = /^\/\/ right: (\d+)\r?\n(?:\/\/ also: .*\r?\n)?namespace example\r?\n/u;

type Example = { id: string; name: string; right: string; text: string };

async function findExamples(): Promise<Array<Example>> {
  const files = await readdir(examples, { recursive: true });

  const found = await Promise.all(
    files
      .filter((file) => file.endsWith(".blood"))
      .toSorted()
      .map(async (name, index) => {
        const text = await readFile(join(examples, name), "utf8");
        const right = heading.exec(text)?.[1];

        return right === undefined
          ? []
          : [{ id: `e${index}`, name, right, text: text.replace(heading, "") }];
      }),
  );

  return found.flat();
}

function describe(outcome: Outcome | undefined, right: string): string {
  if (outcome?.tag !== "ran") {
    return `Blood refuses it: ${outcome?.reason ?? "no answer"}`;
  }

  const isRight = outcome.native === right && outcome.wasm === right;

  return `${isRight ? "right" : "WRONG"}: native ${outcome.native ?? "?"}, wasm ${outcome.wasm}, right ${right}`;
}

await runMain(async () => {
  const found = await findExamples();

  if (found.length === 0) {
    throw new CouldNotRun("no example says which answer is right");
  }

  const outcomes = await runCases(found, true).catch((cause: unknown) => {
    throw Error.isError(cause) && cause.name === CouldNotRun.name
      ? cause
      : new CouldNotRun(
          "cannot build the examples. Install the pinned tools with: pnpm run setup",
          { cause },
        );
  });

  const lines = found.map(({ id, name, right }) => ({
    name,
    text: describe(outcomes.get(id), right),
  }));

  console.log(lines.map(({ name, text }) => `${name}: ${text}`).join("\n"));

  const broken = lines.filter(
    ({ name, text }) => name.includes("/safe/") && !text.startsWith("right"),
  );

  if (broken.length > 0) {
    console.error(`safe examples without the right answer: ${broken.length}`);
  }

  return broken.length > 0 ? exit.failed : exit.ok;
});
