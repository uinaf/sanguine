import { execFileSync } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bigint, function_ as callable, parse } from "valibot";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";

import { toolFolder, tools } from "../toolchain.ts";

const pinned = join(import.meta.dirname, "../pinned.ts");
let root = "";

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "sanguine-blood-"));
  await writeFile(
    join(root, "package.blood"),
    'Package { name: "swap", entry: "swap.run", ffi: Ffi { symbols: ["swap_*"] } }\n',
  );
});

afterEach(() => rm(root, { recursive: true, force: true }));

async function buildAndRun(first: string, second: string): Promise<bigint> {
  await writeFile(
    join(root, "swap.blood"),
    `namespace swap

@inline(never)
fn dbl(x: u64) -> u64 { x * 2 }

@inline(never)
fn inc(x: u64) -> u64 { x + 5 }

@export("swap_run")
pub fn run(x: u64) -> u64 { ${second}(${first}(x)) }
`,
  );
  execFileSync(
    process.execPath,
    [
      ...[pinned, "blood", "build", "swap.run"],
      ...["--emit", "cdylib", "--target", "wasm32-unknown-unknown", "-o", "swap.wasm"],
    ],
    { cwd: root },
  );

  const { instance } = await WebAssembly.instantiate(await readFile(join(root, "swap.wasm")), {});

  return parse(bigint(), parse(callable(), instance.exports["swap_run"])(3n));
}

test("a rebuild after an edit never runs the old code", async () => {
  expect(await buildAndRun("dbl", "inc")).toBe(11n);
  expect(await buildAndRun("inc", "dbl")).toBe(16n);
  expect(await buildAndRun("dbl", "inc")).toBe(11n);
}, 60_000);

test.each([
  [["test", "--engine", "vm"], "warm"],
  [["check"], "warm"],
  [["test", "-k", "vm", "--engine", "native"], "cold"],
  [["test", "-k", "vm"], "cold"],
  [["build", "swap.run"], "cold"],
])("runs blood %j %s", async (args, expected) => {
  await cp(join(pinned, ".."), join(root, "tools"), { recursive: true });

  const folder = toolFolder(root, tools.blood);

  await mkdir(folder, { recursive: true });
  await writeFile(
    join(folder, "blood"),
    '#!/bin/sh\n[ "$BLOOD_QUERY_V2_COLD" = 1 ] && echo cold || echo warm\n',
    { mode: 0o755 },
  );
  expect(
    execFileSync(process.execPath, [join(root, "tools/pinned.ts"), "blood", ...args], {
      encoding: "utf8",
    }).trim(),
  ).toBe(expected);
});
