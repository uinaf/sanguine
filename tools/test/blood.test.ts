import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { bigint, function_ as callable, parse } from "valibot";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";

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
fn double(x: u64) -> u64 { x * 2 }

@inline(never)
fn add_five(x: u64) -> u64 { x + 5 }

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
  expect(await buildAndRun("double", "add_five")).toBe(11n);
  expect(await buildAndRun("add_five", "double")).toBe(16n);
  expect(await buildAndRun("double", "add_five")).toBe(11n);
}, 60_000);
