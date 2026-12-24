import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import {
  array,
  boolean,
  function_ as callable,
  nullable,
  number,
  object,
  parse,
  string,
} from "valibot";

import { findProgram, newBuildPlace } from "../../blood.ts";
import { thisCheckout } from "../../checkout.ts";
import { CouldNotRun } from "../../exit.ts";
import { toolEnvironment, tools } from "../../toolchain.ts";

/** `far` is the text of a second file, in another package. */
export type Case = { id: string; text: string; far?: string };

export const farName = (id: string): string => `${id}_far`;

export type Outcome =
  | { tag: "refused"; reason: string }
  | { tag: "ran"; wasm: string; native: string | undefined };

const longestMs = 20_000;
const run = promisify(execFile);

const failure = object({
  code: nullable(number()),
  killed: boolean(),
  stdout: string(),
  stderr: string(),
});

const exported = object({ pick: callable() });
const checked = object({ diagnostics: array(string()) });
const { root } = thisCheckout();
const { BLOOD_CC: wasmCompiler, ...shared } = toolEnvironment(root);

type Shell = (
  args: Array<string>,
  extra?: Record<string, string>,
  limitMs?: number,
) => Promise<string>;

function shellIn(folder: string): Shell {
  const blood = findProgram(root, tools.blood, "blood");

  return async (args, extra = {}, limitMs = longestMs) => {
    const { env } = await newBuildPlace(folder);

    const { stdout } = await run(blood, args, {
      cwd: folder,
      env: { ...process.env, ...shared, ...env, ...extra },
      timeout: limitMs,
      killSignal: "SIGKILL",
      maxBuffer: 2 ** 28,
    });

    return stdout;
  };
}

async function writePackage(folder: string, cases: Array<Case>, native: boolean): Promise<void> {
  const arms = cases.map(({ id }, index) => `        ${index}u64 => ${id}.case()`);
  const lines = cases.map(({ id }) => `    std.sys.Stdio.write_out("${id} \${${id}.case()}\\n")?`);

  const pick = `@export("pick")
pub fn pick(index: u64) -> u64 {
    match index {
${arms.join("\n")}
        _ => 0u64
    }
}
`;

  const main = `pub fn main() -> u8 needs { std.sys.Stdio } fails { std.sys.IoError } {
${lines.join("\n")}
    0
}
`;

  await writeFile(
    join(folder, "near/package.blood"),
    'Package { name: "search", caps: [.Stdio], ffi: Ffi { symbols: ["pick"] } }\n',
  );
  await writeFile(join(folder, "near/all.blood"), `namespace all\n${native ? main : pick}`);
}

function named(diagnostics: Array<string>, cases: Array<Case>): Map<string, string> {
  const found = new Map<string, string>();
  const known = new Set(cases.map(({ id }) => id));

  for (const text of diagnostics) {
    const id =
      /\((?:[^()]*: ?)?[^()]*\) at (?:near|far)\/(\w+?)(?:_far)?\.blood:/u.exec(text)?.[1] ??
      /\b(?:near|far)\/(\w+?)(?:_far)?\.blood:\d/u.exec(text)?.[1];

    if (id !== undefined && known.has(id) && !found.has(id)) {
      found.set(id, text.split("\n", 1).join());
    }
  }

  return found;
}

async function refusals(shell: Shell, cases: Array<Case>): Promise<Map<string, string> | "none"> {
  try {
    await shell(["--all-errors", "--json", "check"]);

    return "none";
  } catch (error) {
    const { code, stdout, stderr } = parse(failure, error);

    if (code === null) {
      return new Map(cases.length === 1 ? cases.map(({ id }) => [id, "the checker hangs"]) : []);
    }

    if (!stdout.startsWith("{")) {
      return new Map(cases.length === 1 ? cases.map(({ id }) => [id, stderr.slice(0, 300)]) : []);
    }

    const { diagnostics } = parse(checked, JSON.parse(stdout));
    const found = named(diagnostics, cases);

    return found.size === 0 && cases.length === 1
      ? new Map(cases.map(({ id }) => [id, diagnostics.join(" ").slice(0, 300)]))
      : found;
  }
}

async function runWasm(file: string, cases: Array<Case>): Promise<Map<string, string>> {
  const module = await WebAssembly.compile(await readFile(file));

  const answer = (index: number): string => {
    try {
      const { exports } = new WebAssembly.Instance(module, {});

      return String(parse(exported, exports).pick(BigInt(index)));
    } catch (error) {
      return Error.isError(error) && error.name === WebAssembly.RuntimeError.name
        ? "trap"
        : `broken: ${String(error)}`;
    }
  };

  return new Map(cases.map(({ id }, index) => [id, answer(index)]));
}

async function runNative(file: string): Promise<Map<string, string>> {
  const { stdout } = await run(file, [], { timeout: 60_000 }).catch((error: unknown) =>
    parse(failure, error),
  );

  return new Map(
    stdout
      .split("\n")
      .filter((line) => line !== "")
      .map((line): [string, string] => {
        const [id = "", result = ""] = line.split(" ");

        return [id, result];
      }),
  );
}

async function attempt(
  cases: Array<Case>,
  native: boolean,
  buildMs: number,
): Promise<{ outcomes: Map<string, Outcome>; again: Array<Array<Case>> }> {
  const folder = await mkdtemp(join(tmpdir(), "blood-search-"));
  const outcomes = new Map<string, Outcome>();
  const shell = shellIn(folder);
  let left = cases;

  const halves = (): Array<Array<Case>> => {
    const middle = Math.ceil(left.length / 2);

    return [left.slice(0, middle), left.slice(middle)];
  };

  try {
    for (const name of [".git", "near", "far"]) {
      await mkdir(join(folder, name));
    }

    await writeFile(join(folder, "workspace.blood"), 'Workspace { members: ["near", "far"] }\n');
    await writeFile(join(folder, "far/package.blood"), 'Package { name: "far", caps: [] }\n');
    await writeFile(join(folder, "far/far.blood"), "namespace far\n");

    for (const { id, text, far } of cases) {
      await writeFile(join(folder, `near/${id}.blood`), `namespace ${id}\n${text}`);

      if (far !== undefined) {
        const name = farName(id);

        await writeFile(join(folder, `far/${name}.blood`), `namespace ${name}\n${far}`);
      }
    }

    while (left.length > 0) {
      await writePackage(folder, left, false);

      const refused = await refusals(shell, left);

      if (refused === "none") {
        break;
      }

      if (refused.size === 0) {
        return { outcomes, again: halves() };
      }

      for (const [id, reason] of refused) {
        outcomes.set(id, { tag: "refused", reason });
        await rm(join(folder, `near/${id}.blood`));
        await rm(join(folder, `far/${farName(id)}.blood`), { force: true });
      }

      left = left.filter(({ id }) => !refused.has(id));
    }

    const [first] = left;

    if (first === undefined) {
      return { outcomes, again: [] };
    }

    try {
      await shell(
        ["build", "all.pick", "--emit=cdylib", "--target=wasm32-unknown-unknown", "-o", "all.wasm"],
        { BLOOD_CC: wasmCompiler ?? "" },
        buildMs,
      );
    } catch (error) {
      const { killed, stderr } = parse(failure, error);

      if (left.length > 1) {
        return { outcomes, again: halves() };
      }

      if (killed) {
        throw new CouldNotRun(`the build of ${first.id} took longer than ${buildMs} ms`);
      }

      outcomes.set(first.id, { tag: "refused", reason: `build: ${stderr.slice(0, 300)}` });

      return { outcomes, again: [] };
    }

    const wasm = await runWasm(join(folder, "all.wasm"), left);
    const running = left.filter(({ id }) => wasm.get(id) !== "trap");
    let onHost = new Map<string, string>();

    if (native && running.length > 0) {
      await writePackage(folder, running, true);
      await shell(["build", "all.main", "-o", "native"], {
        BLOOD_CC: process.env["BLOOD_CC"] ?? "",
      }).catch((cause: unknown) => {
        const { killed, stderr } = parse(failure, cause);

        throw new CouldNotRun(
          `the native build ${killed ? `took longer than ${longestMs} ms` : `failed: ${stderr.trim()}`}`,
          { cause },
        );
      });
      onHost = await runNative(join(folder, "native"));
    }

    for (const { id } of left) {
      outcomes.set(id, { tag: "ran", wasm: wasm.get(id) ?? "missing", native: onHost.get(id) });
    }

    return { outcomes, again: [] };
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** Builds and runs all cases in one new package, without the ones that Blood refuses. */
export async function runCases(
  cases: Array<Case>,
  native: boolean,
  buildMs = longestMs,
): Promise<Map<string, Outcome>> {
  const outcomes = new Map<string, Outcome>();
  const waiting = [cases];

  for (let batch = waiting.pop(); batch !== undefined; batch = waiting.pop()) {
    if (batch.length > 0) {
      const { outcomes: found, again } = await attempt(batch, native, buildMs);

      for (const [id, outcome] of found) {
        outcomes.set(id, outcome);
      }

      waiting.push(...again);
    }
  }

  if (outcomes.size !== cases.length) {
    throw new CouldNotRun(`${cases.length - outcomes.size} of ${cases.length} cases got no answer`);
  }

  return outcomes;
}
