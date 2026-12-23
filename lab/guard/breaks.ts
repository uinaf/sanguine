import { spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, relative, resolve } from "node:path";
import { text } from "node:stream/consumers";

import { array, type InferOutput, object, parse, string } from "valibot";

const root = join(import.meta.dirname, "../..");
const notSource = new Set(["dist", ".blood", "node_modules"]);

export const breaksFolder = join(import.meta.dirname, "breaks");

export type Break = {
  name: string;
  patch: string;
  isInCore: boolean;
  what: string;
  promise: string;
  rule: string;
  test: string;
  message: string;
};

export type Verdict =
  | { tag: "caught" }
  | { tag: "survived"; why: string }
  | { tag: "could not run"; why: string };

const Report = object({
  testResults: array(
    object({
      name: string(),
      message: string(),
      assertionResults: array(
        object({ title: string(), status: string(), failureMessages: array(string()) }),
      ),
    }),
  ),
});

async function run(command: string, args: Array<string>, cwd: string, core?: string) {
  const child = spawn(command, args, {
    cwd,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      NO_COLOR: "1",
      ...(core === undefined ? null : { SANGUINE_CORE: core }),
    },
  });

  const [out, problems] = await Promise.all([
    text(child.stdout),
    text(child.stderr),
    once(child, "close"),
  ]);

  return { ok: child.exitCode === 0, output: out + problems };
}

export async function readBreak(file: string): Promise<Break> {
  const patch = resolve(file);
  const [head = "", ...changed] = (await readFile(patch, "utf8")).split("\n--- ");
  const line = (key: string): string => new RegExp(`^${key}: (.+)$`, "mu").exec(head)?.[1] ?? "";

  return {
    name: basename(patch, ".patch"),
    patch,
    isInCore: changed.some((file) => file.startsWith("a/blood/")),
    what: line("Break"),
    promise: line("Promise"),
    rule: line("Rule"),
    test: line("Test"),
    message: line("Message"),
  };
}

export async function readBreaks(folder = breaksFolder): Promise<Array<Break>> {
  const files = (await readdir(folder)).filter((file) => file.endsWith(".patch")).toSorted();

  return Promise.all(files.map((file) => readBreak(join(folder, file))));
}

/** Builds the core in a copy of its source. Says why when the patch or the build fails. */
export async function buildCore(
  patch: string | undefined,
  target: string,
): Promise<string | undefined> {
  const copy = await mkdtemp(join(tmpdir(), "sanguine-break-"));

  try {
    await cp(join(root, "blood"), join(copy, "blood"), {
      recursive: true,
      filter: (source) => !notSource.has(basename(source)),
    });

    if (patch !== undefined) {
      const applied = await run("git", ["apply", patch], copy);

      if (!applied.ok) {
        return `the patch does not apply: ${applied.output.trim()}`;
      }
    }

    const built = await run(
      process.execPath,
      [
        ...[join(root, "tools/pinned.ts"), "blood", "build", "wasm.open"],
        ...["--emit", "cdylib", "--target", "wasm32-unknown-unknown", "-o", "core.wasm"],
      ],
      join(copy, "blood"),
    );

    if (!built.ok) {
      return `the core does not build: ${built.output.trim()}`;
    }

    await mkdir(join(target, ".."), { recursive: true });
    await cp(join(copy, "blood/core.wasm"), target);

    return undefined;
  } finally {
    await rm(copy, { recursive: true, force: true });
  }
}

export type Failure = { test: string; message: string };

function failuresIn({ testResults }: InferOutput<typeof Report>): Array<Failure> {
  return testResults.flatMap(({ name, assertionResults }) =>
    assertionResults
      .filter(({ status }) => status === "failed")
      .map(({ title, failureMessages }) => ({
        test: `${relative(root, name)} > ${title}`,
        message: failureMessages.join("\n"),
      })),
  );
}

/** The failed tests of the core, or why they could not run. */
export async function testCore(core: string): Promise<Array<Failure> | string> {
  const folder = await mkdtemp(join(tmpdir(), "sanguine-report-"));
  const file = join(folder, "report.json");

  try {
    const { ok, output } = await run(
      join(root, "node_modules/.bin/vp"),
      ["test", "run", "packages/core", "--reporter=json", `--outputFile=${file}`],
      root,
      core,
    );

    const written = await readFile(file, "utf8").catch(() => undefined);

    if (written === undefined) {
      return `the tests gave no report: ${output.trim()}`;
    }

    const report = parse(Report, JSON.parse(written));
    const failures = failuresIn(report);
    const ran = report.testResults.every(({ assertionResults }) => assertionResults.length > 0);

    if (report.testResults.length === 0 || !ran || ok !== (failures.length === 0)) {
      return `a test file did not run: ${output.trim()}`;
    }

    return failures;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

export function judge({ test, message }: Break, failures: Array<Failure>): Verdict {
  if (failures.length === 0) {
    return { tag: "survived", why: "every test passed" };
  }

  const named = failures.find((failure) => failure.test === test);

  if (named === undefined) {
    return {
      tag: "survived",
      why: `"${test}" passed. These failed: ${failures.map((failure) => failure.test).join(", ")}`,
    };
  }

  return named.message.includes(message)
    ? { tag: "caught" }
    : { tag: "survived", why: `"${test}" failed with another message: ${named.message}` };
}

export async function tryBreak(planted: Break, core: string): Promise<Verdict> {
  if (planted.what === "" || planted.test === "" || planted.message === "") {
    return { tag: "could not run", why: "the file needs the lines Break, Test and Message" };
  }

  const problem = await buildCore(planted.patch, core);

  if (problem !== undefined) {
    return { tag: "could not run", why: problem };
  }

  const failures = await testCore(core);

  return Array.isArray(failures)
    ? judge(planted, failures)
    : { tag: "could not run", why: failures };
}
