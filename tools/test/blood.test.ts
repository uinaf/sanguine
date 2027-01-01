import {
  type ChildProcess,
  type ChildProcessByStdio,
  execFileSync,
  spawn,
  spawnSync,
} from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Readable } from "node:stream";
import { text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";

import { bigint, function_ as callable, parse } from "valibot";
import { afterEach, beforeEach, expect, onTestFinished, test } from "vite-plus/test";

import { bloodSource, sourceFolder } from "../blood-source.ts";
import { cacheFolder, toolFolder, tools } from "../toolchain.ts";
import { copyTools } from "./copy.ts";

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
  [["check"]],
  [["lint"]],
  [["test", "--engine", "vm"]],
  [["test", "-k", "vm"]],
  [["build", "swap.run"]],
])("gives blood %j a new store and takes it away", async (args) => {
  await copyTools(root);

  const folder = toolFolder(root, tools.blood);

  await mkdir(folder, { recursive: true });
  await writeFile(
    join(folder, "blood"),
    '#!/bin/sh\nmkdir "$BLOOD_DB" && echo "$BLOOD_QUERY_V2_COLD $BLOOD_DB"\n',
    { mode: 0o755 },
  );

  const stores = [1, 2].map(() => {
    const [cold, store = ""] = execFileSync(
      process.execPath,
      [join(root, "tools/pinned.ts"), "blood", ...args],
      { encoding: "utf8" },
    )
      .trim()
      .split(" ");

    expect([cold, existsSync(dirname(store))]).toEqual(["1", false]);

    return store;
  });

  expect(new Set(stores).size).toBe(2);
});

const storesIn = (folder: string) => readdir(folder).catch(() => []);

test("no command leaves a store in the home folder, beside the sources or in the cache", async () => {
  const [home, sources] = [join(root, "home"), join(root, "sources")];
  const kept = join(cacheFolder(join(import.meta.dirname, "../..")), "blood/v1/ws");
  const before = await storesIn(kept);

  await Promise.all([mkdir(home), mkdir(sources)]);
  await rename(join(root, "package.blood"), join(sources, "package.blood"));
  await writeFile(
    join(sources, "swap.blood"),
    'namespace swap\n\n@export("swap_run")\npub fn run() -> u64 { 1 }\n\ntest "one" { assert run() == 1 }\n',
  );

  for (const args of [
    ["check"],
    ["lint"],
    ["test", "--engine", "vm"],
    ["build", "swap.run", "--emit", "cdylib", "--target", "wasm32-unknown-unknown", "-o", "a.wasm"],
  ]) {
    execFileSync(process.execPath, [pinned, "blood", ...args], {
      cwd: sources,
      env: { ...process.env, HOME: home },
    });
  }

  expect(await readdir(home)).toEqual([]);
  expect((await readdir(sources)).toSorted()).toEqual(["a.wasm", "package.blood", "swap.blood"]);
  expect(await storesIn(kept)).toEqual(before);
}, 60_000);

test("a build gives the same file in another folder and after another history", async () => {
  const build = async (folder: string): Promise<string> => {
    execFileSync(
      process.execPath,
      [
        ...[pinned, "blood", "build", "schemacheck.root"],
        ...["--emit", "cdylib", "--target", "wasm32-unknown-unknown", "-o", "out.wasm"],
      ],
      { cwd: folder },
    );

    return createHash("sha256")
      .update(await readFile(join(folder, "out.wasm")))
      .digest("hex");
  };

  const sources = join(import.meta.dirname, "../../blood");
  const [fresh, used] = [join(root, "fresh"), join(root, "a longer path/used")];

  await Promise.all(
    [fresh, used].map((folder) =>
      cp(sources, folder, {
        recursive: true,
        filter: (from) => !/[/\\](?:\.blood|dist|node_modules)$/u.test(from),
      }),
    ),
  );

  const workspace = await readFile(join(used, "workspace.blood"), "utf8");

  await mkdir(join(used, "gone"));
  await writeFile(
    join(used, "gone/package.blood"),
    'Package { name: "gone", entry: "gone.add" }\n',
  );
  await writeFile(
    join(used, "gone/gone.blood"),
    "namespace gone\n\npub fn add(left: i32, right: i32) -> i64 { left.to_i64() + right.to_i64() }\n",
  );
  await writeFile(
    join(used, "workspace.blood"),
    workspace.replace("members: [", 'members: ["gone", '),
  );
  execFileSync(process.execPath, [pinned, "blood", "check"], { cwd: used });
  await rm(join(used, "gone"), { recursive: true });
  await writeFile(join(used, "workspace.blood"), workspace);

  const isSame = (await build(used)) === (await build(fresh));

  expect(isSame ? "the same file" : "another file").toBe("the same file");
}, 120_000);

async function buildWith(script: string): Promise<ChildProcessByStdio<null, Readable, Readable>> {
  await copyTools(root);

  const folder = toolFolder(root, tools.blood);

  await mkdir(folder, { recursive: true });
  await writeFile(
    join(folder, "blood"),
    `#!/bin/sh\nmkdir "$BLOOD_DB" "$BLOOD_OBJ_CACHE"\necho left > "$TMPDIR/left"\necho "$BLOOD_DB"\n${script}\n`,
    { mode: 0o755 },
  );

  return spawn(process.execPath, [join(root, "tools/pinned.ts"), "blood", "build", "swap.run"], {
    stdio: ["ignore", "pipe", "pipe"],
  });
}

const waits = "exec sleep 60";
const endsItself = 'trap "exit 1" INT TERM\nfor _ in $(seq 300); do sleep 0.1; done';

test.each([
  ["SIGINT", waits],
  ["SIGTERM", waits],
  ["SIGINT", endsItself],
  ["SIGHUP", waits],
] as const)(
  "%s stops a build, and all that it wrote goes away: %j",
  async (signal, script) => {
    const child = await buildWith(script);
    const ended = once(child, "exit");
    const [text] = await once(child.stdout, "data");
    const place = dirname(String(text).trim());

    expect((await readdir(place, { recursive: true })).toSorted()).toEqual([
      ...["objects", "scratch", "scratch/left", "sources", "store"],
    ]);
    child.kill(signal);
    expect(await ended).toEqual([null, signal]);
    expect(existsSync(place)).toBe(false);
  },
  20_000,
);

async function gatherWith(chmod: string): Promise<ChildProcessByStdio<null, null, Readable>> {
  await once(await buildWith("exit 0"), "exit");

  const programs = join(root, "programs");

  await mkdir(programs);
  await writeFile(join(programs, "chmod"), `#!/bin/sh\n${chmod}\n`, { mode: 0o755 });

  for (const folder of Object.keys(bloodSource.folders)) {
    await mkdir(join(sourceFolder(root), folder), { recursive: true });
  }

  const stamp = join(sourceFolder(root), "pkg/otel/attribute.blood");

  await mkdir(join(stamp, ".."));
  await writeFile(stamp, `priv const SDK_VERSION: str = "${bloodSource.version}"\n`);

  await symlink(join(import.meta.dirname, "../../node_modules"), join(root, "node_modules"));

  return spawn(process.execPath, [join(root, "tools/build.ts"), "parser"], {
    env: { ...process.env, PATH: `${programs}:${process.env["PATH"]}` },
    stdio: ["ignore", "ignore", "pipe"],
    detached: true,
  });
}

test("Ctrl+C while a build still gathers its sources ends it by the signal", async () => {
  const started = join(root, "started");
  const child = await gatherWith(`echo > "${started}"; exec sleep 60`);

  onTestFinished(() => {
    spawnSync("kill", ["-KILL", "--", `-${child.pid}`]);
  });

  const ended = once(child, "exit");

  await expect.poll(() => existsSync(started), { timeout: 10_000 }).toBe(true);
  process.kill(-(child.pid ?? Number.NaN), "SIGINT");

  const end = await Promise.race([ended, sleep(5000, "still running", { ref: false })]);

  expect(end).toEqual([null, "SIGINT"]);
}, 20_000);

const deaths = [
  ["INT", [null, "SIGINT"]],
  ["TERM", [null, "SIGTERM"]],
  ["HUP", [null, "SIGHUP"]],
  ["KILL", [2, null]],
] as const;

async function endOf(child: ChildProcess & { stderr: Readable }) {
  const [said, end] = await Promise.all([text(child.stderr), once(child, "close")]);

  return { end, said };
}

test.each(deaths)("a build whose helper dies first by SIG%s says so: %j", async (signal, end) => {
  const { said, ...ended } = await endOf(await gatherWith(`kill -${signal} $$`));

  expect(ended).toEqual({ end });
  expect(said).toContain("Command failed: chmod");
});

test.each(deaths)("a build whose Blood dies first by SIG%s says so: %j", async (signal, end) => {
  const { said, ...ended } = await endOf(await buildWith(`kill -${signal} $$`));

  expect(ended).toEqual({ end });
  expect(said).toContain(`/blood was ended by SIG${signal}\n`);
});

test.each([
  ["exit 0", 0],
  ["exit 1", 1],
] as const)("a build that ends takes its place away: %s", async (script, code) => {
  const child = await buildWith(script);
  const ended = once(child, "exit");
  const [text] = await once(child.stdout, "data");

  expect(await ended).toEqual([code, null]);
  expect(existsSync(dirname(String(text).trim()))).toBe(false);
});

test.each([
  [["build", "swap.run", "--db", "store"]],
  [["build", "--db=store", "swap.run"]],
  [["--db", "store", "build", "swap.run"]],
  [["--json", "--db=store", "check"]],
])("refuses a store by hand: blood %j", (args) => {
  const { status, stderr } = spawnSync(process.execPath, [pinned, "blood", ...args], {
    cwd: root,
    encoding: "utf8",
  });

  expect([status, stderr.trim()]).toEqual([
    2,
    "could not run: this command chooses the store of Blood itself. Leave out --db",
  ]);
  expect(existsSync(join(root, "store"))).toBe(false);
});

test("a store from the shell is used by no command", async () => {
  const env = { ...process.env, BLOOD_DB: join(root, "from the shell") };

  await writeFile(
    join(root, "swap.blood"),
    'namespace swap\n\n@export("swap_run")\npub fn run() -> u64 { 1 }\n',
  );
  execFileSync(process.execPath, [pinned, "blood", "check"], { cwd: root, env });
  execFileSync(
    process.execPath,
    [
      ...[pinned, "blood", "build", "swap.run"],
      ...["--emit", "cdylib", "--target", "wasm32-unknown-unknown", "-o", "swap.wasm"],
    ],
    { cwd: root, env },
  );
  expect(existsSync(env.BLOOD_DB)).toBe(false);
});
