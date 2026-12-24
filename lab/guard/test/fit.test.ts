import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

import { afterEach, beforeEach, expect, test } from "vite-plus/test";

import { moveBreaks } from "../fit.ts";

let root = "";
let patch = "";

const similar = "more than one place in code.ts looks like its own";
const notPlain = "it is not a plain change of one file";

const git = (...args: Array<string>): string =>
  execFileSync(
    "git",
    ["-c", "user.name=a", "-c", "user.email=a@example.com", "-c", "commit.gpgsign=false", ...args],
    { cwd: root, encoding: "utf8" },
  );

const body = (name: string, line = "return left;"): string =>
  [
    `function ${name}() {`,
    "  a();",
    "  b();",
    "  c();",
    `  ${line}`,
    "  d();",
    "  e();",
    "  f();",
    "}",
    "",
  ].join("\n");

const far = body("far", "return near;").replaceAll("();", "(far);");
const save = (text: string): Promise<void> => writeFile(join(root, "code.ts"), text);
const turn = (code: string): string => code.replace("left", "right").replace("near", "away");

async function commit(code: string): Promise<void> {
  await save(code);
  git("add", "code.ts");
  git("commit", "--quiet", "--message", "code");
}

async function plant(code: string): Promise<string> {
  await commit(code);
  await save(turn(code));

  const text = `Break: It turns right\nGot: "right"\n\n${git("diff", "--", "code.ts")}`;

  await writeFile(patch, text);
  await save(code);

  return text;
}

async function move(file = patch, at = root): Promise<string> {
  const { text } = await moveBreaks(at, [file]);
  const [first = ""] = text.split("\n");

  return first.replace(/^A PERSON DECIDES {2}\S+: /u, "");
}

async function fit(code: string): Promise<string> {
  await save(code);

  return move();
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "sanguine-fit-"));
  patch = join(root, "lab/guard/breaks/a.patch");
  await mkdir(join(root, "lab/guard/breaks"), { recursive: true });
  git("init", "--quiet", "--initial-branch", "main");
});

afterEach(() => rm(root, { recursive: true, force: true }));

test("a break whose lines moved gets new line numbers, and nothing else changes", async () => {
  const before = await plant(body("one"));
  const code = `// new\n// new\n${body("one")}`;

  expect(await fit(code)).toBe("0 fit, 1 moved, 0 need a person");
  expect(await readFile(patch, "utf8")).toBe(before.replace("@@ -2,7 +2,7 @@", "@@ -4,7 +4,7 @@"));
  expect(await move(relative(process.cwd(), patch))).toBe("1 fit, 0 moved, 0 need a person");
});

test("a break of a file with Windows line ends moves too", async () => {
  await plant(body("one").replaceAll("\n", "\r\n"));

  expect(await fit(`// new\r\n${body("one").replaceAll("\n", "\r\n")}`)).toBe(
    "0 fit, 1 moved, 0 need a person",
  );
});

test("each part of a break moves by its own distance", async () => {
  const before = await plant(body("one") + far);

  const code = `${body("one")}// new\n// new\n${far}`;

  expect(await fit(code)).toBe("0 fit, 1 moved, 0 need a person");

  expect((await readFile(patch, "utf8")).match(/^@@ .*? @@/gmu)).toEqual([
    "@@ -2,7 +2,7 @@",
    "@@ -13,7 +13,7 @@",
  ]);

  git("apply", patch);

  expect(await readFile(join(root, "code.ts"), "utf8")).toBe(turn(code));

  await writeFile(patch, before);

  expect(await fit(far + body("one"))).toBe("its parts have another order in code.ts now");
});

test("a break stays as it is when a person must decide", async () => {
  const both = body("one") + body("two");

  await commit(body("one"));

  const before = await plant(both);

  expect(await fit(`${body("one", "return other;")}${body("two")}`)).toBe(similar);
  expect(await fit(`// new\n${both}`)).toBe(similar);
  expect(await fit(body("one", "return other;"))).toBe(
    "code.ts has no such line any more: return left;",
  );
  expect(await fit(`// new\n${body("one").replace("c()", "g()")}`)).toBe(
    "the lines around it in code.ts are others now",
  );

  await rm(join(root, "code.ts"));

  expect(await move()).toBe("code.ts is gone");
  expect(await readFile(patch, "utf8")).toBe(before);
});

test("a second place that is new is not taken either", async () => {
  await plant(body("one"));

  expect(await fit(`// new\n${body("one")}${body("two")}`)).toBe(similar);
});

test("a break that fits only the staged code is not moved", async () => {
  await commit("// empty\n");
  await plant(body("one"));
  git("reset", "--quiet", "--soft", "HEAD~1");

  expect(await fit(`// new\n${body("one")}`)).toBe("it fits no commit of code.ts");
});

test("a break of the other side moves while a merge is not finished", async () => {
  await commit(body("one", "return other;"));
  git("checkout", "--quiet", "-b", "lane");
  await commit(`// new\n${body("one", "return other;")}`);
  git("checkout", "--quiet", "main");
  await plant(body("one"));
  git("checkout", "--quiet", "lane");
  git("merge", "--quiet", "--no-commit", "main");

  expect(await move()).toBe("0 fit, 1 moved, 0 need a person");
});

test("a patch that is not a plain change of one file is left to a person", async () => {
  const text = await plant(body("one"));
  const [head = ""] = text.split(/^@@/mu);
  const [, change = ""] = text.split("\n\n");

  const lastLine = "\\ No newline at end of file\n";
  const empty = "diff --git a/empty.ts b/empty.ts\nnew file mode 100644\nindex 0000000..e69de29\n";

  await rm(join(root, "code.ts"));

  const deletion = git("diff", "--", "code.ts");

  await save(body("one"));

  const others = {
    "no part": head,
    "two files": text + change.slice(change.indexOf("--- a/")),
    "a new name": text.replace("+++ b/code.ts", "+++ b/new.ts"),
    "a deleted file": `Break: It is gone\n\n${deletion}`,
    "a space": text.replaceAll("code.ts", "my code.ts"),
    "no last line end": text + lastLine,
    "no last line end before the change": text.replace("+  return", `${lastLine}+  return`),
    "no last line end in the second part": `${text}@@ -20 +20 @@\n-x\n+y\n${lastLine}`,
    "a wrong count of lines": text.replace("@@ -2,7 +2,7 @@", "@@ -2,9 +2,9 @@"),
    "a new empty file before it": text.replace("diff --git", `${empty}diff --git`),
  };

  const said: Record<string, string> = {};

  for (const [name, each] of Object.entries(others)) {
    await writeFile(patch, each);
    said[name] = await move();
  }

  expect(said).toEqual(Object.fromEntries(Object.keys(others).map((name) => [name, notPlain])));
});

test("the command names each break that needs a person, and how to run a moved one", async () => {
  const text = await plant(body("one"));

  await save(`// new\n${body("one")}`);
  await writeFile(join(root, "lab/guard/breaks/b.patch"), text.replace("return left", "return up"));
  await mkdir(join(root, "lab/guard/breaks/c.patch"));

  const { code, text: said } = await moveBreaks(root, []);

  expect(said.replace(/Error: .*/u, "Error")).toBe(
    [
      "A PERSON DECIDES  lab/guard/breaks/b.patch: code.ts has no such line any more: return up;",
      "A PERSON DECIDES  lab/guard/breaks/c.patch: Error",
      "0 fit, 1 moved, 2 need a person",
      "A moved break proves nothing until it ran again:",
      "pnpm guard lab/guard/breaks/a.patch",
    ].join("\n"),
  );
  expect(code).toBe(1);
  expect((await moveBreaks(root, [patch])).code).toBe(0);
});

test("a clone without the whole history is refused", async () => {
  const before = await plant(body("one"));

  await commit(`// new\n${body("one")}`);
  git("clone", "--quiet", "--depth", "1", `file://${root}`, "shallow");

  const answer = await move(patch, join(root, "shallow")).catch(String);

  expect(answer.split(",")[0]).toBe("CouldNotRun: the whole history is not here");

  await rm(join(root, ".git"), { recursive: true });

  const without = await move().catch(String);

  expect(without.split(",")[0]).toBe("CouldNotRun: the whole history is not here");
  expect(await readFile(patch, "utf8")).toBe(before);
});
