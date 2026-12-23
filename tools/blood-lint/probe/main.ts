import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { function_ as callable, literal, object, parse, string } from "valibot";

import { thisCheckout } from "../../checkout.ts";
import { CouldNotRun, exit, runMain } from "../../exit.ts";
import { toolEnvironment, toolFolder, tools } from "../../toolchain.ts";

type Example = { name: string; side: string; right: string; text: string };

type Answers = { refused: string } | { refused: undefined; native: string; wasm: string };

const refusal = object({ code: literal(exit.failed), stderr: string() });
const exported = object({ case: callable() });
const run = promisify(execFile);
const { root } = thisCheckout();
const blood = join(toolFolder(root, tools.blood), tools.blood.programs[0].path);
const { BLOOD_CC: wasmCompiler, ...shared } = toolEnvironment(root);
const environment = { ...process.env, ...shared };
const examples = join(import.meta.dirname, "../examples");

const manifest = `Package {
    name: "example"
    caps: [.Stdio]
    ffi: Ffi { symbols: ["case"] }
}
`;

const program = `
pub fn main() -> u8 needs { std.sys.Stdio } fails { std.sys.IoError } {
    std.sys.Stdio.write_out("\${case()}")?
    0
}
`;

async function findExamples(): Promise<Array<Example>> {
  const files = await readdir(examples, { recursive: true });

  const found = await Promise.all(
    files
      .filter((file) => file.endsWith(".blood"))
      .toSorted()
      .map(async (name) => {
        const text = await readFile(join(examples, name), "utf8");
        const right = /^\/\/ right: (\d+)\r?\n/u.exec(text)?.[1];

        return right === undefined ? [] : [{ name, side: name.split("/")[1] ?? "", right, text }];
      }),
  );

  return found.flat();
}

async function answers(text: string): Promise<Answers> {
  const folder = await mkdtemp(join(tmpdir(), "blood-probe-"));

  const call = async (file: string, args: Array<string>, extra = {}): Promise<string> => {
    const env = { ...environment, ...extra };
    const { stdout } = await run(file, args, { cwd: folder, env, timeout: 120_000 });

    return stdout.trim();
  };

  try {
    await mkdir(join(folder, ".git"));
    await writeFile(join(folder, "package.blood"), manifest);
    await writeFile(
      join(folder, "example.blood"),
      text.replace("pub fn case()", '@export("case")\npub fn case()') + program,
    );

    const refused = await call(blood, ["check"]).then(
      () => undefined,
      (error: unknown) => parse(refusal, error).stderr.split("\n", 1).join(),
    );

    if (refused !== undefined) {
      return { refused };
    }

    await call(blood, ["build", "example.main", "-o", "native"]);
    await call(
      blood,
      [
        "build",
        "example.case",
        "--emit=cdylib",
        "--target=wasm32-unknown-unknown",
        "-o",
        "case.wasm",
      ],
      { BLOOD_CC: wasmCompiler },
    );

    const { instance } = await WebAssembly.instantiate(await readFile(join(folder, "case.wasm")));
    const { case: inWasm } = parse(exported, instance.exports);

    return {
      refused,
      native: await call(join(folder, "native"), []),
      wasm: String(inWasm()),
    };
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

await runMain(async () => {
  const waiting = await findExamples();

  if (waiting.length === 0) {
    throw new CouldNotRun("no example says which answer is right");
  }

  const lines: Array<string> = [];
  let failed = false;

  const worker = async (): Promise<void> => {
    for (let next = waiting.pop(); next !== undefined; next = waiting.pop()) {
      const { name, side, right, text } = next;

      const got = await answers(text).catch((cause: unknown) => {
        throw new CouldNotRun(
          `cannot build ${name}. Install the pinned tools with: pnpm run setup`,
          { cause },
        );
      });

      if (got.refused !== undefined) {
        failed ||= side === "safe";
        lines.push(`${name}: Blood refuses it: ${got.refused}`);
      } else {
        const isRight = got.native === right && got.wasm === right;

        failed ||= side === "safe" && !isRight;
        lines.push(
          `${name}: ${isRight ? "right" : "WRONG"}: native ${got.native}, wasm ${got.wasm}, right ${right}`,
        );
      }
    }
  };

  await Promise.all(Array.from({ length: availableParallelism() }, worker));
  console.log(lines.toSorted().join("\n"));

  if (failed) {
    console.error("a safe example gives a wrong answer");
  }

  return failed ? exit.failed : exit.ok;
});
