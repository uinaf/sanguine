import { once } from "node:events";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { number, object, parse } from "valibot";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { fetchCompiler } from "../parser/build.ts";

let root = "";
let folder = "";

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "sanguine-fetch-"));
  folder = join(root, "sources");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

const listen = () => vi.spyOn(console, "error").mockImplementation(() => {});

function isRunning(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

async function replaceGit(command: string, script: string): Promise<() => Promise<number>> {
  const [programs, calls] = [join(root, "programs"), join(root, "calls")];

  await mkdir(programs);
  await writeFile(calls, "");
  await writeFile(
    join(programs, "git"),
    `#!/bin/sh\ncase " $* " in *" ${command} "*) echo >> "${calls}"; ${script};; esac\n`,
    { mode: 0o755 },
  );
  vi.stubEnv("PATH", `${programs}:${process.env["PATH"]}`);

  return async () => (await readFile(calls, "utf8")).length;
}

test.each(["http", "https"])(
  "a silent %s server cannot stop the fetch, and nothing is left of it",
  async (scheme) => {
    const said = listen();
    let [calls, open] = [0, 0];

    const silent = createServer((socket) => {
      calls += 1;
      open += 1;
      socket.on("error", () => {}).on("close", () => (open -= 1));
      socket.resume();
    }).listen(0, "127.0.0.1");

    await once(silent, "listening");

    const { port } = parse(object({ port: number() }), silent.address());

    vi.stubEnv("GIT_CONFIG_COUNT", "1");
    vi.stubEnv("GIT_CONFIG_KEY_0", `url.${scheme}://127.0.0.1:${port}/.insteadOf`);
    vi.stubEnv("GIT_CONFIG_VALUE_0", "https://github.com/");

    try {
      await expect(fetchCompiler(folder, 3000)).rejects.toThrow(
        /^cannot fetch the source of Blood [\d.]+ in 3 s, try 2 of 2$/u,
      );
      expect(said.mock.calls).toEqual([[expect.stringMatching(/ in 3 s, try 1 of 2$/u)]]);
      expect(calls).toBe(2);
      expect(await readdir(folder)).toEqual([]);
      await expect.poll(() => open, { timeout: 2000 }).toBe(0);
    } finally {
      silent.close();
    }
  },
  30_000,
);

test("a checkout that never ends stops too", async () => {
  listen();

  const calls = await replaceGit("checkout", "exec sleep 60");

  await expect(fetchCompiler(folder, 1000)).rejects.toThrow(/ in 1 s, try 2 of 2$/u);
  expect(await calls()).toBe(2);
}, 20_000);

test.each(["exit 1", "exec sleep 60"])(
  "a fetch stops in time, also when nobody can list its processes: %s",
  async (script) => {
    listen();

    const calls = await replaceGit(
      "checkout",
      'sleep 60 & echo $! >> "$0.helpers"; echo $$ >> "$0.pids"; exec sleep 60',
    );

    const pidsIn = async (name: string): Promise<Array<number>> =>
      (await readFile(join(root, "programs", name), "utf8")).trim().split("\n").map(Number);

    await writeFile(join(root, "programs/ps"), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
    await expect(fetchCompiler(folder, 1000)).rejects.toThrow(/ in 1 s, try 2 of 2$/u);
    expect(await calls()).toBe(2);
    expect(await readdir(folder)).toEqual([]);

    expect((await pidsIn("git.pids")).filter(isRunning)).toEqual([]);

    for (const helper of await pidsIn("git.helpers")) {
      process.kill(helper);
    }
  },
  30_000,
);

test("a fetch that ran out of time may work the second time", async () => {
  const said = listen();

  await replaceGit("fetch", `[ -e "${root}/again" ] || { echo > "${root}/again"; exec sleep 60; }`);

  const git = join(root, "programs/git");
  const script = await readFile(git, "utf8");

  await writeFile(git, script.replace("#!/bin/sh", '#!/bin/sh\nmkdir -p "$2/.git"'));

  const target = await fetchCompiler(folder, 1000);

  expect(await readdir(folder)).toEqual([target.split("/").at(-1)]);
  expect(said).toHaveBeenCalledTimes(1);

  const kill = vi.spyOn(process, "kill");

  await sleep(1200);
  expect(kill, "after its time, when it is long over").not.toHaveBeenCalled();
}, 20_000);

test("a fetch that fails at once is not tried again", async () => {
  const said = listen();
  const calls = await replaceGit("fetch", "exit 1");

  await expect(fetchCompiler(folder, 5000)).rejects.toThrow(
    /^cannot fetch the source of Blood [\d.]+$/u,
  );
  expect(await calls()).toBe(1);
  expect(said).not.toHaveBeenCalled();
}, 20_000);
