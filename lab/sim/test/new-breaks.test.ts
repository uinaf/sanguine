import { execFileSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";

import { judgeNew, type Seen, tryNewBreaks } from "../src/breaks.ts";
import { breaks, sim } from "./run.ts";

const quick = "an-unknown-answer-counts-as-saved";

let root = "";
let folder = "";

const git = (...args: Array<string>): string =>
  execFileSync(
    "git",
    ["-c", "user.name=a", "-c", "user.email=a@example.com", "-c", "commit.gpgsign=false", ...args],
    { cwd: root, encoding: "utf8" },
  );

const copy = (name: string, as = name): Promise<void> =>
  copyFile(join(breaks, `${name}.patch`), join(folder, `${as}.patch`));

function commit(): void {
  git("add", ".");
  git("commit", "--quiet", "--message", "breaks");
}

const log = vi.spyOn(console, "log").mockImplementation(() => {});

const judge = (...tags: ReadonlyArray<Seen | "could not run">): number =>
  judgeNew(new Map(tags.map((tag, index) => [`break ${index + 1}`, { tag }] as const)));

const said = (): string => log.mock.calls.flat().join("\n");

beforeEach(async () => {
  log.mockClear();
  root = await mkdtemp(join(tmpdir(), "sanguine-new-breaks-"));
  folder = join(root, "lab/guard/breaks");
  await mkdir(folder, { recursive: true });
  git("init", "--quiet", "--initial-branch", "main");
  await copy(quick, "an-old-one");
  commit();
  git("switch", "--quiet", "--create", "lane");
});

afterEach(() => rm(root, { recursive: true, force: true }));

test("a new break that the simulator misses is named", () => {
  expect({ code: judge("caught", "not seen"), said: said() }).toEqual({
    code: 6,
    said: `New breaks that the simulator must catch: 2. Missed: 1
break 2: not seen. Say why in lab/sim/src/blind.ts, or let the judge see it`,
  });
  expect(judge("caught")).toBe(0);
  expect(judge("not seen", "could not run")).toBe(2);
});

test("a new break that is caught, listed or not for a story needs no word", async () => {
  await copy(quick, "a-new-one");
  await copy(quick, "constructor");
  await copy("no-head-check");
  await copy("an-exception-covers-what-we-ship");
  commit();

  expect(await tryNewBreaks(root, "main")).toBe(0);
  expect(said()).toContain("must catch: 2. Missed: 0");
}, 120_000);

test("a break that only main removed is not new, and a renamed one is", async () => {
  git("switch", "--quiet", "main");
  await rm(join(folder, "an-old-one.patch"));
  commit();
  git("switch", "--quiet", "lane");

  expect(await tryNewBreaks(root, "main")).toBe(0);
  expect(said()).toBe("New breaks that the simulator must catch: 0. Missed: 0");

  await rm(join(folder, "an-old-one.patch"));
  await copy(quick, "an-old-one-with-a-new-name");
  commit();

  expect(await tryNewBreaks(root, "main")).toBe(0);
  expect(said()).toContain("must catch: 1. Missed: 0");
}, 120_000);

test("a clone without main gets no answer, and hears how to get it", async () => {
  await expect(tryNewBreaks(root, "origin/main")).rejects.toThrow(
    "Run: git fetch origin main:refs/remotes/origin/main. A shallow clone needs --unshallow too",
  );
});

test("another base that Git does not know gets no answer and no such advice", () => {
  expect(sim("--breaks", "--since", "origin/no-such-branch")).toEqual({
    code: 2,
    output: 'could not run: Git cannot compare this checkout with "origin/no-such-branch"\n',
  });
});

test("--since does nothing alone, so it is refused", () => {
  expect(sim("--since", "origin/main")).toEqual({
    code: 2,
    output: "could not run: --since works only with --breaks\n",
  });
});
