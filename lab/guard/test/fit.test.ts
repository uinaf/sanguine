import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, test } from "vite-plus/test";

import { fitAgain } from "../fit.ts";

let root = "";
let patch = "";

const git = (...args: Array<string>): string =>
  execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@example.com", ...args], {
    cwd: root,
    encoding: "utf8",
  });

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

const save = (text: string): Promise<void> => writeFile(join(root, "code.ts"), text);

async function plant(code: string): Promise<string> {
  await save(code);
  git("add", "code.ts");
  git("-c", "commit.gpgsign=false", "commit", "--quiet", "--message", "code");
  await save(code.replace("return left;", "return right;"));

  const text = `Break: It turns right\nGot: "right"\n\n${git("diff", "--", "code.ts")}`;

  await writeFile(patch, text);

  return text;
}

async function fit(code: string): Promise<string> {
  await save(code);

  const [found] = await fitAgain(root, [patch]);

  return found?.tag === "ask" ? found.why : (found?.tag ?? "nothing");
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "sanguine-fit-"));
  patch = join(root, "a.patch");
  git("init", "--quiet");
});

afterEach(() => rm(root, { recursive: true, force: true }));

test("a break whose lines moved gets new line numbers, and nothing else changes", async () => {
  const before = await plant(body("one"));
  const code = `// new\n// new\n${body("one")}`;

  expect(await fit(code)).toBe("moved");
  expect(await readFile(patch, "utf8")).toBe(before.replace("@@ -2,7 +2,7 @@", "@@ -4,7 +4,7 @@"));
  expect(await fit(code)).toBe("fits");

  git("apply", patch);

  expect(await readFile(join(root, "code.ts"), "utf8")).toBe(code.replace("left", "right"));
});

test("a break stays as it is when a person must decide", async () => {
  const both = body("one") + body("two");
  const before = await plant(both);
  const similar = "more than one place in code.ts looks like its own";

  expect(await fit(`${body("one", "return other;")}${body("two")}`)).toBe(similar);
  expect(await fit(`// new\n${both}`)).toBe(similar);
  expect(await fit(body("one", "return other;"))).toBe(
    "code.ts has no such line any more: return left;",
  );
  expect(await fit(`// new\n${body("one").replace("c()", "g()")}`)).toBe(
    "the lines around it in code.ts are others now",
  );
  expect(await readFile(patch, "utf8")).toBe(before);
});

test("a second place that is new is not taken either", async () => {
  await plant(body("one"));

  expect(await fit(`// new\n${body("one")}${body("two")}`)).toBe(
    "more than one place in code.ts looks like its own",
  );
});

test("a clone without the whole history is refused", async () => {
  const before = await plant(body("one"));

  await plant(`// new\n${body("one")}`);
  await writeFile(patch, before);
  git("clone", "--quiet", "--depth", "1", `file://${root}`, "shallow");

  const shallow = join(root, "shallow");

  const answer = await fitAgain(shallow, [patch]).then(([found]) => found?.tag, String);

  expect(answer?.split(",")[0]).toBe("CouldNotRun: this clone does not have the whole history");
  expect(await readFile(patch, "utf8")).toBe(before);
});

test("a break that fits only the staged code is not moved", async () => {
  await plant("// empty\n");
  await plant(body("one"));
  git("reset", "--quiet", "--soft", "HEAD~1");

  expect(await fit(`// new\n${body("one")}`)).toBe("it fits no commit of code.ts");
});

test("a break that nobody can read does not hide the others", async () => {
  await plant(body("one"));
  await save(`// new\n${body("one")}`);

  const seen = await fitAgain(root, [join(root, "gone.patch"), patch]).then(
    (all) => all.map(({ tag }) => tag),
    String,
  );

  expect(seen).toEqual(["ask", "moved"]);
});
