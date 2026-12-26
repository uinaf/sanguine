import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  chmod,
  lutimes,
  mkdir,
  mkdtemp,
  readdir,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";

const helper = new URL("../run-folder.ts", import.meta.url).href;
let parent = "";

beforeEach(async () => {
  parent = await mkdtemp(join(tmpdir(), "parent-"));
});

afterEach(() => rm(parent, { recursive: true, force: true }));

async function startRun(
  last: string,
  env: NodeJS.ProcessEnv = { TMPDIR: parent },
  cwd = process.cwd(),
): Promise<ChildProcess> {
  const makes = `require("fs").mkdtempSync(require("os").tmpdir() + "/sanguine-room-")`;
  const locks = `mkdir -p "$TMPDIR/copy/inside" && chmod 555 "$TMPDIR/copy"`;

  const program = `
    import { execFileSync } from "node:child_process";
    import useRunFolder from ${JSON.stringify(helper)};
    process.on("message", () => {});
    useRunFolder();
    useRunFolder();
    for (const _ of [1, 2]) execFileSync(process.execPath, ["-e", ${JSON.stringify(makes)}]);
    execFileSync("/bin/sh", ["-c", ${JSON.stringify(locks)}]);
    process.send("made");
    await new Promise((resolve) => process.once("message", resolve));
    process.disconnect();
    ${last}
  `;

  const child = spawn(process.execPath, ["--input-type=module", "-e", program], {
    ...{ cwd, env: { ...process.env, ...env } },
    stdio: ["ignore", "ignore", "ignore", "ipc"],
  });

  await once(child, "message");

  return child;
}

test.each([
  ["ends", "", undefined],
  ["fails", "throw new Error('a test failed');", undefined],
  ["gets SIGTERM", "setInterval(() => {}, 1000);", "SIGTERM"],
  ["is killed", "setInterval(() => {}, 1000);", "SIGKILL"],
] as const)("a run that %s leaves no folder behind", async (_, last, signal) => {
  const child = await startRun(last);
  const [folder = "", ...others] = await readdir(parent);

  expect(others, "one folder for all").toEqual([]);
  expect(await readdir(join(parent, folder))).toHaveLength(4);

  const ended = once(child, "exit");

  if (signal === undefined) {
    child.send("go on");
  } else {
    child.kill(signal);
  }

  await ended;

  if (signal === undefined) {
    expect(await readdir(parent), "at once").toEqual([]);
  }

  await expect.poll(() => readdir(parent)).toEqual([]);
});

test("a run with a relative TMPDIR leaves no folder behind", async () => {
  await mkdir(join(parent, "here"));

  const child = await startRun("setInterval(() => {}, 1000);", { TMPDIR: "here" }, parent);
  const ended = once(child, "exit");

  expect(await readdir(join(parent, "here"))).toHaveLength(1);
  child.kill("SIGKILL");
  await ended;
  await expect.poll(() => readdir(join(parent, "here"))).toEqual([]);
});

test("two runs at the same time keep a folder each", async () => {
  const first = await startRun("");
  const [mine = ""] = await readdir(parent);
  const second = await startRun("");
  const [theirs = "", ...others] = (await readdir(parent)).filter((name) => name !== mine);

  expect(others).toEqual([]);

  const firstEnded = once(first, "exit");

  first.send("go on");
  await firstEnded;
  await expect
    .poll(() => readdir(parent), { message: "only the folder of the first one goes" })
    .toEqual([theirs]);
  expect(await readdir(join(parent, theirs))).toHaveLength(4);

  const secondEnded = once(second, "exit");

  second.send("go on");
  await secondEnded;
  await expect.poll(() => readdir(parent)).toEqual([]);
});

test("a run that lives for longer than a day keeps its folder until it ends", async () => {
  const old = new Date(Date.now() - 25 * 60 * 60 * 1000);
  const long = await startRun("");
  const [folder = ""] = await readdir(parent);

  await utimes(join(parent, folder), old, old);

  const short = await startRun("");
  const shortEnded = once(short, "exit");

  short.send("go on");
  await shortEnded;
  expect(await readdir(join(parent, folder))).toHaveLength(4);

  const longEnded = once(long, "exit");

  long.send("go on");
  await longEnded;
  await expect.poll(() => readdir(parent)).toEqual([]);
});

test("a run removes what an older one left a day ago, and nothing else", async () => {
  const old = new Date(Date.now() - 25 * 60 * 60 * 1000);
  const others = ["notes", "sanguine-blood-store-abcdef", "sanguine-review"];
  const outside = join(parent, "notes");
  const gone = spawnSync(process.execPath, ["--version"]);

  for (const name of ["run", "guard", "blood"].map((each) => `sanguine-${each}-abcdef`)) {
    await mkdir(join(parent, name, "inside"), { recursive: true });
    await writeFile(join(parent, name, "owner.pid"), `${gone.pid}`);
    await utimes(join(parent, name), old, old);
  }

  for (const name of others) {
    await mkdir(join(parent, name, "inside"), { recursive: true });
    await writeFile(join(parent, name, "file"), "");
    await chmod(join(parent, name, "file"), 0o444);
    await utimes(join(parent, name), old, old);
  }

  const unreadable = join(parent, "sanguine-run-noread");

  await mkdir(join(unreadable, "owner.pid"), { recursive: true });
  await utimes(unreadable, old, old);
  await symlink(outside, join(parent, "sanguine-run-linked"));
  await lutimes(join(parent, "sanguine-run-linked"), old, old);
  await writeFile(join(parent, "sanguine-run-isfile"), "");
  await utimes(join(parent, "sanguine-run-isfile"), old, old);
  await mkdir(join(parent, "sanguine-run-young1"));

  const child = await startRun("");
  const ended = once(child, "exit");

  child.send("go on");
  await ended;
  await expect
    .poll(async () => (await readdir(parent)).toSorted())
    .toEqual(
      [...others, "sanguine-run-isfile", "sanguine-run-linked", "sanguine-run-young1"].toSorted(),
    );
  expect((await stat(join(outside, "file"))).mode & 0o777, "nothing behind a link").toBe(0o444);
});

test("the tests themselves run in such a folder", () => {
  expect(basename(tmpdir())).toMatch(/^sanguine-run-/u);
});
