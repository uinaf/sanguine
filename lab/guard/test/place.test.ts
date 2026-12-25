import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, test } from "vite-plus/test";

import { notPlain, place, placeAll, readPatch } from "../place.ts";

const repository = join(import.meta.dirname, "../../..");
const twice = "more than one place in code.ts looks like its own";
const othersAround = "the lines around it in code.ts are others now";

let root = "";

const git = (...args: Array<string>): string =>
  execFileSync("git", args, { cwd: root, encoding: "utf8" });

const save = (text: string): Promise<void> => writeFile(join(root, "code.ts"), text);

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
const turn = (code: string): string => code.replace("left", "right").replace("near", "away");
const top = "// new\n".repeat(5);

async function makePatch(from: string, to: string, ...options: Array<string>): Promise<string> {
  await save(from);
  git("add", "code.ts");
  await save(to);

  return `Break: It turns right\nGot: "right"\n\n${git("diff", ...options, "--", "code.ts")}`;
}

function plant(patch: string, source: string): string {
  const changes = readPatch(patch);

  if (changes === undefined) {
    return notPlain;
  }

  let now = source;

  for (const change of changes) {
    const placed = place(change, now);

    if (placed.tag === "refused") {
      return placed.why.replace(/\. Make it again.*/u, "");
    }

    now = placed.source;
  }

  return now;
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "sanguine-place-"));
  git("init", "--quiet");
});

afterEach(() => rm(root, { recursive: true, force: true }));

test("every deliberate break has exactly one place in the code", async () => {
  const folder = join(repository, "lab/guard/breaks");

  const homeless = await Promise.all(
    (await readdir(folder)).map(async (name) => {
      const changes = readPatch(await readFile(join(folder, name), "utf8"));

      if (changes === undefined) {
        return [`${name}: ${notPlain}`];
      }

      const placed = await placeAll(repository, changes);

      return placed.tag === "refused" ? [`${name}: ${placed.why}`] : [];
    }),
  );

  expect(homeless.flat()).toEqual([]);
});

const windows = (code: string): string => code.replaceAll("\n", "\r\n");
const added = (code: string): string => code.replace("  d();\n", "  d();\n  again();\n");
const last = `${body("one")}last();\n`;

test.each([
  ["a changed line", body("one"), turn(body("one"))],
  ["a line that it only adds", body("one"), added(body("one"))],
  ["two parts", body("one") + far, turn(body("one") + far)],
  ["the first line", body("one"), `first();\n${body("one")}`],
  ["the last line", last, last.replace("last", "other")],
  ["a line after the last one", last, `${last}more();\n`],
  ["Windows line ends", windows(body("one")), windows(turn(body("one")))],
])("planted where its lines stand, whatever the number says: %s", async (_, from, to) => {
  const patch = await makePatch(from, to);
  const [before, after] = from.includes("\r") ? [windows(top), windows(far)] : [top, far];

  expect(plant(patch, from)).toBe(to);

  if (from !== body("one") + far) {
    expect(plant(patch, before + from + after)).toBe(before + to + after);
  }
});

test("each part goes to its own place, and the parts keep their order", async () => {
  const patch = await makePatch(body("one") + far, turn(body("one") + far));

  expect(plant(patch, body("one") + top + far)).toBe(turn(body("one") + top + far));
  expect(plant(patch, far + body("one"))).toBe(
    "its parts do not follow each other in code.ts any more",
  );
});

test("a similar place is never taken instead, also when the number fits", async () => {
  const patch = await makePatch(body("one"), turn(body("one")));

  expect(plant(patch, body("one") + body("two"))).toBe(twice);
  expect(plant(patch, body("one", "return other;") + body("two").replace("c()", "g()"))).toBe(
    othersAround,
  );
});

test("a break whose lines are gone is refused", async () => {
  const patch = await makePatch(body("one"), turn(body("one")));
  const addition = await makePatch(body("one"), added(body("one")));

  expect(plant(patch, body("one", "return other;"))).toBe(
    "code.ts has no such line any more: return left;",
  );
  expect(plant(patch, windows(body("one")))).toBe(
    "code.ts has no such line any more: return left;",
  );
  expect(plant(addition, body("one").replace("  e()", "  g()"))).toBe(othersAround);
});

test("a mistake that the code already has is refused, and never taken out", async () => {
  const change = await makePatch(body("one"), turn(body("one")));
  const addition = await makePatch(body("one"), added(body("one")));
  const removal = await makePatch(added(body("one")), body("one"));

  expect(plant(change, turn(body("one")))).toBe("code.ts has no such line any more: return left;");
  expect(plant(addition, added(body("one")))).toBe(othersAround);
  expect(plant(removal, body("one"))).toBe("code.ts has no such line any more: again();");
});

test("parts may touch, but never share a line", async () => {
  const from = "a\nleft\nx\nb\nc\nd\nx\nnear\nz\n";
  const patch = await makePatch(from, turn(from), "--unified=1");

  expect(plant(patch, "a\nleft\nx\nx\nnear\nz\n")).toBe("a\nright\nx\nx\naway\nz\n");
  expect(plant(patch, "a\nleft\nx\nnear\nz\n")).toBe(
    "its parts do not follow each other in code.ts any more",
  );
});

test("a part needs a line around it, and it must change something", async () => {
  const patch = await makePatch(body("one"), turn(body("one")));

  for (const to of [turn(body("one")), added(body("one"))]) {
    const bare = await makePatch(body("one"), to, "--unified=0");

    expect(plant(bare, body("one"))).toBe(
      "a part has no line around it from code.ts. Make it with git diff",
    );
  }

  const whole = await makePatch("left\n", "right\n");

  expect(plant(whole, "left\n")).toBe("right\n");
  expect(plant(whole, "left\nmore\n")).toBe(
    "a part has no line around it from code.ts. Make it with git diff",
  );
  expect(plant(patch.replace("+  return right", "+  return left"), body("one"))).toBe(
    "it does not change code.ts",
  );
});

test("a patch of two files changes both, with and without the line of git", async () => {
  const patch = await makePatch(body("one"), turn(body("one")));
  const [, change = ""] = patch.split("\n\n");
  const bare = change.slice(change.indexOf("--- a/"));

  await save(body("one"));
  await writeFile(join(root, "other.ts"), `// other\n${body("one")}`);

  for (const second of [change, bare]) {
    const both = `${patch}${second.replaceAll("code.ts", "other.ts")}`;

    const placed = await placeAll(root, readPatch(both) ?? []);

    expect(placed.tag === "placed" ? [...placed.sources] : placed.why).toEqual([
      ["code.ts", turn(body("one"))],
      ["other.ts", `// other\n${turn(body("one"))}`],
    ]);
  }
});

test("a second change of a file starts from the first, and nothing is written", async () => {
  const first = await makePatch(body("one") + far, body("one", "return right;") + far);
  const second = await makePatch(body("one") + far, body("one") + turn(far));

  await save(body("one") + far);

  const changes = [first, second].flatMap((each) => readPatch(each) ?? []);
  const placed = await placeAll(root, changes);

  expect(placed.tag === "placed" ? [...placed.sources] : placed.why).toEqual([
    ["code.ts", turn(body("one") + far)],
  ]);
  expect(await readFile(join(root, "code.ts"), "utf8")).toBe(body("one") + far);

  await rm(join(root, "code.ts"));

  expect(await placeAll(root, changes)).toEqual({ tag: "refused", why: "code.ts is gone" });
});

test("a patch that is not a plain change of files is refused", async () => {
  const text = await makePatch(body("one"), turn(body("one")));
  const lastLine = "\\ No newline at end of file\n";
  const empty = "diff --git a/empty.ts b/empty.ts\nnew file mode 100644\nindex 0000000..e69de29\n";

  await rm(join(root, "code.ts"));

  const others = {
    "no part": text.slice(0, text.indexOf("@@")),
    "no patch": "Break: It turns right\n",
    "a new name": text.replace("+++ b/code.ts", "+++ b/new.ts"),
    "a deleted file": git("diff", "--", "code.ts"),
    "another mode": text.replace("index", "old mode 100644\nnew mode 100755\nindex"),
    "a file outside": text.replaceAll("code.ts", "../code.ts"),
    "a detour": text.replaceAll("code.ts", "lab/../code.ts"),
    "a dot": text.replaceAll("code.ts", "./code.ts"),
    "two slashes": text.replaceAll("code.ts", "lab//code.ts"),
    "a space": text.replaceAll("code.ts", "my code.ts"),
    "no last line end": text + lastLine,
    "a wrong count of old lines": text.replace("@@ -2,7 +2,7 @@", "@@ -2,9 +2,7 @@"),
    "a wrong count of new lines": text.replace("@@ -2,7 +2,7 @@", "@@ -2,7 +2,9 @@"),
    "a new empty file before it": text.replace("diff --git", `${empty}diff --git`),
    "a new empty file after it": text + empty,
    "text after it": `${text}the end\n`,
  };

  const read = Object.entries(others).filter(([, each]) => readPatch(each) !== undefined);

  expect(read.map(([name]) => name)).toEqual([]);
});
