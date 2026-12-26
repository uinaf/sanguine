import { execFileSync } from "node:child_process";
import { once } from "node:events";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createServer, type Server, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { gzipSync } from "node:zlib";

import { number, object, parse } from "valibot";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { type Source, sourceFolder } from "../blood-source.ts";
import { treeId } from "../git-tree.ts";
import { download, installSource } from "../install.ts";

const aDay = "2026-01-01T00:00:00Z";
let root = "";
let repository = "";
let archives = "";
let server: Server;
let calls = 0;
let answer: (response: ServerResponse, call: number) => void | Promise<void> = () => {};

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "sanguine-source-"));
  repository = join(root, "repository");
  archives = join(root, "archives");
  calls = 0;
  server = createServer((_, response) => {
    calls += 1;
    void answer(response, calls);
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  server.closeAllConnections();
  server.close();
  await rm(root, { recursive: true, force: true });
});

const listen = () => vi.spyOn(console, "error").mockImplementation(() => {});

function address(): string {
  const { port } = parse(object({ port: number() }), server.address());

  return `http://127.0.0.1:${port}/`;
}

const endOf = (work: Promise<unknown>): Promise<string> =>
  work.then(
    () => "it worked",
    (error: unknown) => String(error).replace(address(), "URL"),
  );

const git = (...args: Array<string>): Buffer =>
  execFileSync(
    "git",
    [
      ...["-c", "user.name=a", "-c", "user.email=a", "-c", "commit.gpgsign=false"],
      ...["-c", "core.autocrlf=false", "-c", "core.quotepath=false", ...args],
    ],
    {
      cwd: repository,
      env: { ...process.env, GIT_AUTHOR_DATE: aDay, GIT_COMMITTER_DATE: aDay },
    },
  );

const idOf = (what: string): string => git("rev-parse", what).toString().trim();

async function commitFiles(): Promise<Source> {
  const files = {
    "std/a": "",
    "std/a.b": "a file whose name begins like the one of a folder",
    "std/a-folder/deep/er": "deep",
    "std/a-folder.txt": "after the folder with a dash, before the one with a slash",
    "std/Großes Ä 漢字": "Мы\r\n",
    "std/bytes": Buffer.from([0, 255, 13, 10, 0]),
    "compiler/program": "#!/bin/sh\n",
    "compiler/not-for-its-owner": "git looks only at the right of the owner to run it",
    "pkg/one": "1",
    "site/other": "left out",
  };

  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(repository, path)), { recursive: true });
    await writeFile(join(repository, path), content);
  }

  await chmod(join(repository, "compiler/program"), 0o755);
  await chmod(join(repository, "compiler/not-for-its-owner"), 0o655);
  await symlink("../std/a.b", join(repository, "compiler/link"));
  git("init", "--quiet");
  git("add", "--all");
  git("commit", "--quiet", "--message", "one");

  return {
    version: "1",
    commit: idOf("HEAD"),
    url: address(),
    folders: { compiler: idOf("HEAD:compiler"), pkg: idOf("HEAD:pkg"), std: idOf("HEAD:std") },
  };
}

const archiveOf = (commit: string, what = commit): Buffer =>
  git("archive", `--prefix=blood-${commit}/`, what);

async function relink(): Promise<void> {
  await rm(join(repository, "compiler/link"));
  await symlink("../std/a", join(repository, "compiler/link"));
}

test("a folder has the id that git gives it", async () => {
  await commitFiles();
  expect(await treeId(join(repository, "std"))).toBe(idOf("HEAD:std"));
  expect(await treeId(join(repository, "compiler"))).toBe(idOf("HEAD:compiler"));
});

test.each([1, 9])(
  "the source is taken from its archive, however well that is packed: %i",
  async (level) => {
    const source = await commitFiles();

    answer = (response) => {
      response.end(gzipSync(archiveOf(source.commit), { level }));
    };

    await installSource(root, archives, source);
    await installSource(root, archives, source);

    const folder = sourceFolder(root, source);

    expect(calls, "the second time it is there").toBe(1);
    expect((await readdir(folder)).toSorted()).toEqual(["compiler", "pkg", "std"]);
    expect(await readFile(join(folder, "std/Großes Ä 漢字"), "utf8")).toBe("Мы\r\n");
    expect(await readdir(dirname(folder))).toHaveLength(1);
  },
);

test("a source without one of its folders is taken again", async () => {
  const source = await commitFiles();
  const folder = sourceFolder(root, source);

  answer = (response) => {
    response.end(gzipSync(archiveOf(source.commit)));
  };

  await installSource(root, archives, source);
  await rm(join(folder, "std"), { recursive: true });
  await installSource(root, archives, source);
  expect((await readdir(folder)).toSorted()).toEqual(["compiler", "pkg", "std"]);
});

test("a kept source whose files are wrong is downloaded once, and wrong again is an error", async () => {
  const said = listen();
  const source = await commitFiles();
  const right = gzipSync(archiveOf(source.commit));

  answer = (response) => {
    response.end(right);
  };

  await installSource(join(root, "first"), archives, source);
  await installSource(join(root, "second"), archives, source);
  expect(calls, "the second checkout downloads nothing").toBe(1);

  const [name = ""] = await readdir(archives);

  await writeFile(join(repository, "std/one-more"), "must not stay for the next try");
  git("add", "--all");
  git("commit", "--quiet", "--message", "two");

  const wrong = gzipSync(archiveOf(source.commit, "HEAD"));

  await writeFile(join(archives, name), wrong);
  await installSource(join(root, "third"), archives, source);
  expect(calls).toBe(2);
  expect(await readFile(join(archives, name))).toEqual(right);

  await writeFile(join(archives, name), right.subarray(0, right.length / 2));
  answer = (response) => {
    response.end(wrong);
  };

  expect(await endOf(installSource(join(root, "fourth"), archives, source))).toContain(
    "Error: URL has other files in std than commit",
  );
  expect(calls).toBe(3);
  expect(await readdir(archives)).toEqual([]);
  expect(said.mock.calls.map(([line]) => String(line).split(":")[0])).toEqual([
    "The kept archive of the source of blood 1 is removed and downloaded again",
    "The kept archive of the source of blood 1 is removed and downloaded again",
  ]);
  expect(said.mock.calls.some(([line]) => String(line).includes("\n"))).toBe(false);
});

test.each([
  ["that is no archive", () => gzipSync("only text")],
  ["that is cut", (whole: Buffer) => whole.subarray(0, whole.length / 2)],
  [
    "without one of its folders",
    (_: Buffer, commit: string) =>
      gzipSync(git("archive", `--prefix=blood-${commit}/`, commit, "std", "compiler")),
  ],
])("a kept source %s is downloaded again", async (_, change) => {
  const said = listen();
  const source = await commitFiles();
  const whole = gzipSync(archiveOf(source.commit));

  answer = (response) => {
    response.end(whole);
  };

  await installSource(join(root, "first"), archives, source);

  const [name = ""] = await readdir(archives);

  await writeFile(join(archives, name), change(whole, source.commit));
  await installSource(join(root, "second"), archives, source);
  expect(await readFile(join(archives, name))).toEqual(whole);
  expect(calls).toBe(2);
  expect(said.mock.calls.map(([line]) => String(line).replace(address(), "URL"))).toEqual([
    "The kept archive of the source of blood 1 is removed and downloaded again: URL is damaged or not complete",
  ]);
});

test("a kept source stays when tar is missing, and setup says that", async () => {
  const said = listen();
  const source = await commitFiles();

  answer = (response) => {
    response.end(gzipSync(archiveOf(source.commit)));
  };

  await installSource(join(root, "first"), archives, source);

  const kept = await readdir(archives);

  vi.stubEnv("PATH", root);
  expect(await endOf(installSource(join(root, "second"), archives, source))).toBe(
    "Error: spawn tar ENOENT",
  );
  vi.unstubAllEnvs();
  expect(await readdir(archives)).toEqual(kept);
  expect(said).not.toHaveBeenCalled();
  expect(calls).toBe(1);
});

test("two installs at once leave the folder of the first one alone", async () => {
  const source = await commitFiles();
  const folder = sourceFolder(root, source);
  const waiting: Array<ServerResponse> = [];

  const send = (response: ServerResponse | undefined) => {
    response?.end(gzipSync(archiveOf(source.commit)));
  };

  answer = (response) => {
    waiting.push(response);
  };

  const both = [installSource(root, archives, source), installSource(root, archives, source)];

  await expect.poll(() => waiting.length).toBe(2);
  send(waiting[0]);
  await Promise.race(both);

  const first = await stat(folder);

  send(waiting[1]);
  await Promise.all(both);
  expect((await stat(folder)).ino, "the folder that a build may read").toBe(first.ino);
});

test.each([
  ["another text", "std", async () => writeFile(join(repository, "std/a-folder/deep/er"), "deeq")],
  ["one file more", "std", async () => writeFile(join(repository, "std/more"), "")],
  ["one file less", "std", async () => rm(join(repository, "std/a"))],
  [
    "another name",
    "std",
    async () => rename(join(repository, "std/a.b"), join(repository, "std/a.c")),
  ],
  ["a file that is a program now", "std", async () => chmod(join(repository, "std/a.b"), 0o755)],
  ["another text in pkg", "pkg", async () => writeFile(join(repository, "pkg/one"), "2")],
  ["a link to another file", "compiler", relink],
])("an archive with %s is refused, and nothing of it stays", async (_, folder, change) => {
  const source = await commitFiles();

  await change();
  git("add", "--all");
  git("commit", "--quiet", "--message", "two");
  answer = (response) => {
    response.end(gzipSync(archiveOf(source.commit, "HEAD")));
  };

  expect(await endOf(installSource(root, archives, source))).toBe(
    `Error: URL has other files in ${folder} than commit ${source.commit}. Expected the tree ${source.folders[folder]}, got ${idOf(`HEAD:${folder}`)}`,
  );
  expect(await readdir(dirname(sourceFolder(root, source)))).toEqual([]);
});

test.each([
  ["never answers", () => {}],
  ["stops in the middle", (response: ServerResponse) => void response.write("half")],
])("a download from a server that %s ends and says why", async (_, silent) => {
  const said = listen();
  const why = "the server said nothing for 0.2 s";

  answer = silent;
  expect(await endOf(download(address(), join(root, "file"), 200))).toBe(
    `CouldNotRun: could not download URL, try 3 of 3: ${why}`,
  );
  expect(said.mock.calls.map(([line]) => String(line).replace(address(), "URL"))).toEqual([
    `could not download URL, try 1 of 3: ${why}`,
    `could not download URL, try 2 of 3: ${why}`,
  ]);
  expect(calls).toBe(3);
});

test("a download that the server does not have is asked for three times", async () => {
  const said = listen();

  answer = (response) => void response.writeHead(404).end();
  expect(await endOf(download(address(), join(root, "file"), 1000))).toBe(
    "CouldNotRun: could not download URL, try 3 of 3: the server answered 404",
  );
  expect(said).toHaveBeenCalledTimes(2);
  expect(calls).toBe(3);
});

test.each([
  ["got no answer", () => {}],
  ["was refused", (response: ServerResponse) => void response.writeHead(503).end()],
  ["was cut", (response: ServerResponse) => void response.destroy()],
])("a download that %s may work the second time", async (_, failed) => {
  listen();
  answer = (response, call) => {
    if (call > 1) {
      response.end("whole");
    } else {
      failed(response);
    }
  };

  await download(address(), join(root, "file"), 1000);
  expect(await readFile(join(root, "file"), "utf8")).toBe("whole");
});

test("a slow download goes on as long as something comes", async () => {
  answer = async (response) => {
    for (const part of ["a", "b", "c", "d", "e", "f"]) {
      response.write(part);
      await sleep(400);
    }

    response.end();
  };

  expect(await endOf(download(address(), join(root, "file"), 1500))).toBe("it worked");
  expect(await readFile(join(root, "file"), "utf8")).toBe("abcdef");
  expect(calls).toBe(1);
});
