import { execFile, execFileSync } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { number, object, parse } from "valibot";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";

import { findUnexplained, readTimed } from "../review-policy.ts";

const day = "2026-01-01T00:00:00Z";
const script = join(import.meta.dirname, "../review.ts");
const page = "https://github.com/uinaf/sanguine/pull/7#issuecomment-1";
const laterPage = page.replace(/1$/u, "2");
const claude = "<sub>Written by an AI agent (OpenCode, claude-opus-5-6)</sub>";
let root = "";
let server: Server;
let summary = "";
let answers: Map<string, { status: number; body: unknown }>;

function git(...args: Array<string>): string {
  return execFileSync(
    "git",
    [
      ...[
        "-c",
        "user.name=test",
        "-c",
        "user.email=test@example.com",
        "-c",
        "commit.gpgsign=false",
      ],
      ...["-c", "core.hooksPath=/dev/null", ...args],
    ],
    {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GIT_AUTHOR_DATE: day, GIT_COMMITTER_DATE: day },
    },
  ).trim();
}

async function commit(files: Record<string, string>): Promise<string> {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), content);
  }

  git("add", "--all");
  git("commit", "--message", "change");

  return git("rev-parse", "HEAD");
}

function addCommits(count: number): void {
  const input = Array.from(
    { length: count },
    (_, at) =>
      `commit refs/heads/lane\ncommitter test <test@example.com> ${1_800_000_000 + at} +0000\ndata 1\nx\n${at === 0 ? "from refs/heads/lane^0\n" : ""}\n`,
  ).join("");

  execFileSync("git", ["fast-import", "--quiet"], { cwd: root, input });
}

const ownCommits = (): Array<string> =>
  git("rev-list", "--reverse", "refs/remotes/origin/main..HEAD")
    .split("\n")
    .filter((sha) => sha !== "");

function listCommits(commits: Array<string>, reasons: Record<string, string> = {}): void {
  for (let at = 0; at <= commits.length; at += 100) {
    answers.set(`/repos/uinaf/sanguine/pulls/7/commits?per_page=100&page=${at / 100 + 1}`, {
      status: 200,
      body: commits.slice(at, at + 100).map((sha) => {
        const reason = reasons[sha] ?? "valid";

        return { sha, commit: { verification: { verified: reason === "valid", reason } } };
      }),
    });
  }
}

function describePull(text: string): void {
  listCommits(ownCommits());
  answers.set("/repos/uinaf/sanguine/pulls/7", {
    status: 200,
    body: {
      number: 7,
      body: text,
      base: { ref: "main" },
      head: { sha: git("rev-parse", "HEAD") },
    },
  });
}

function comment(
  text: string,
  changes: { author_association?: string; html_url?: string } = {},
): void {
  answers.set(`/repos/uinaf/sanguine/issues/comments/1`, {
    status: 200,
    body: {
      body: text,
      author_association: "MEMBER",
      html_url: page,
      ...changes,
    },
  });
}

async function check(
  pull = "7",
  env: Record<string, string> = {},
): Promise<{ code: number; output: string }> {
  const { port } = parse(object({ port: number() }), server.address());

  return new Promise((resolve) => {
    const child = execFile(
      process.execPath,
      [script, pull, root],
      {
        env: {
          ...process.env,
          GITHUB_API_URL: `http://127.0.0.1:${port}`,
          GITHUB_REPOSITORY: "uinaf/sanguine",
          GITHUB_STEP_SUMMARY: summary,
          REVIEW_HEAD: git("rev-parse", "HEAD"),
          ...env,
        },
      },
      (_, out, problems) => {
        resolve({ code: child.exitCode ?? -1, output: out + problems });
      },
    );
  });
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "sanguine-review-"));
  summary = join(root, ".git-summary");
  answers = new Map();
  server = createServer((request, response) => {
    const answer = answers.get(request.url ?? "") ?? { status: 404, body: {} };

    response.statusCode = answer.status;
    response.end(JSON.stringify(answer.body));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  git("init", "--initial-branch", "main");
  await commit({ "docs/rules.md": "- R1. One\n- R2. Two\n", "README.md": "Hello\n" });
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("checkout", "-b", "lane");
});

afterEach(async () => {
  server.close();
  await rm(root, { recursive: true, force: true });
});

test("a signed change that costs no time passes", async () => {
  await commit({ "README.md": "Hello you\n" });
  describePull(claude);
  expect(await check()).toMatchObject({ code: 0 });
});

test("a commit without a good signature is named on every page", async () => {
  addCommits(170);

  const own = ownCommits();
  const [early = "", late = ""] = [own[3], own[169]];

  describePull(claude);
  expect(await check()).toMatchObject({ code: 0 });
  listCommits(own, { [early]: "unsigned", [late]: "unknown_key" });
  expect(await check()).toMatchObject({
    code: 1,
    output: expect.stringContaining(
      `  ${early.slice(0, 8)} unsigned\n  ${late.slice(0, 8)} unknown_key\n`,
    ),
  });
});

test("it could not run when two pages overlap and hide a commit", async () => {
  addCommits(102);

  const own = ownCommits();
  const [before = "", hidden = "", last = ""] = own.slice(99);

  describePull(claude);
  listCommits([...own.slice(0, 100), before, last], { [hidden]: "unsigned" });
  expect(await check()).toMatchObject({
    code: 2,
    output: expect.stringContaining(`only one of them has: ${hidden.slice(0, 8)}. Start`),
  });
});

test.each<[string, (own: Array<string>) => Array<string>, string]>([
  ["one commit less", (own) => own.slice(1), "Git has 100, GitHub has 99"],
  ["one commit more", (own) => [...own, "a".repeat(40)], "only one of them has: aaaaaaaa"],
  ["another head", (own) => [...own.slice(1), "a".repeat(40)], "Git has 100, GitHub has 100"],
  ["no commit", () => [], "Git has 100, GitHub has 0"],
])("it could not run when GitHub lists %s", async (_, change, problem) => {
  addCommits(100);
  describePull(claude);
  listCommits(change(ownCommits()));
  expect(await check()).toMatchObject({ code: 2, output: expect.stringContaining(problem) });
});

test("it could not run with more commits than GitHub lists, or with none", async () => {
  describePull(claude);
  expect(await check()).toMatchObject({
    code: 2,
    output: expect.stringContaining("Git has 0, GitHub has 0"),
  });
  addCommits(250);
  describePull(claude);
  expect(await check()).toMatchObject({ code: 0 });
  addCommits(1);
  describePull(claude);
  expect(await check()).toMatchObject({
    code: 2,
    output: expect.stringContaining("has 251 commits, and GitHub lists only the first 250"),
  });
});

const patch = (path: string, promise: string): Record<string, string> => ({
  [`lab/guard/${path}.patch`]: `Break: One mistake\nPromise: ${promise}\nRule: E4\n\n Promise: no\n`,
});

async function loseBreaks(): Promise<void> {
  await changeMain({
    ...patch("breaks/no-order", "same-canvas"),
    ...patch("breaks/no-order-at-all", "same-canvas"),
    ...patch("breaks/no-license", "licenses-fit"),
    ...patch("controls/it-throws", "the-sample-works"),
  });
  git("merge", "main");
  git("mv", "lab/guard/breaks/no-order.patch", "lab/guard/breaks/a-new-name.patch");
  git("rm", "lab/guard/controls/it-throws.patch");
  await commit(patch("breaks/no-license", "same-canvas"));
}

async function checkLosses(text: string): Promise<{ code: number; missing: Array<string> }> {
  describePull(`${text}\n\n${claude}`);

  const { code, output } = await check();

  return {
    code,
    missing: [...output.matchAll(/^(.*), because \.\.\.$/gmu)].map(([, loss = ""]) => loss),
  };
}

const losses = ["Moved break: no-license", "Removed break: no-order", "Removed break: it-throws"];

const reasons = losses.map((loss) => `${loss}, because no test can see it`);

test("the text must say why a break went away or moved to another promise", async () => {
  await loseBreaks();
  expect(await checkLosses("Faster")).toEqual({ code: 1, missing: losses });

  for (const [at, loss] of losses.entries()) {
    expect(await checkLosses(reasons.toSpliced(at, 1).join("\n"))).toEqual({
      code: 1,
      missing: [loss],
    });
  }

  expect(await checkLosses(reasons.join("\r\n"))).toEqual({ code: 0, missing: [] });
});

test("a break that main deleted, and a new one, need no reason", async () => {
  await changeMain(patch("breaks/no-order", "same-canvas"));
  git("merge", "main");
  git("checkout", "main");
  git("rm", "lab/guard/breaks/no-order.patch");
  await changeMain({ "README.md": "One break less\n" });
  git("merge", "--no-edit", "main");
  await commit(patch("breaks/no-license", "licenses-fit"));
  expect(await checkLosses("Safer")).toEqual({ code: 0, missing: [] });
});

test.each([
  ["a sentence", "Removed break: no-order was not needed"],
  ["words before it", "I Removed break: no-order, because it is old"],
  ["a folded part", "<details>\n\nRemoved break: no-order, because it is old\n\n</details>"],
  [
    "a part folded twice",
    "<details open>\n<details>\n</details>\nRemoved break: no-order, because it is old\n</DETAILS>",
  ],
  ["a code block", "```text\nRemoved break: no-order, because it is old\n```"],
  ["a longer code block", "~~~~\n~~~\nRemoved break: no-order, because it is old\n~~~~ no\n~~~~"],
  ["a list", "- Removed break: no-order, because it is old"],
  ["a comment", "<!--\nRemoved break: no-order, because it is old\n-->"],
  ["the target of a link", "[notes](https://example.com/no-order)"],
  ["a longer name", "Removed break: no-order-at-all, because it is old"],
  ["another kind", "Moved break: no-order, because it is old"],
  ["no reason", "Removed break: no-order"],
  ["an empty reason", "Removed break: no-order, because "],
  ["a reason without a word", "Removed break: no-order, because ..."],
  ["a reason on the next line", "Removed break: no-order, because\nit is old"],
])("%s does not explain a removed break", (_, text) => {
  const loss = ["Removed break: no-order"];

  expect(findUnexplained(loss, text)).toEqual(loss);
  expect(findUnexplained(loss, `${loss[0]}, because it is old\n${text}`)).toEqual([]);
});

test.each([
  "<details>",
  "<details>\n</details>",
  "`<!--` <details> `-->`",
  "<details></pre>",
  '<a title="',
  "```",
  "~~~ text",
  "<!--",
])("a reason after %s does not count, and one before it does", (start) => {
  const [loss = "", line] = ["Removed break: no-order", "Removed break: no-order, because old"];

  expect(findUnexplained([loss], `${line}\n${start}\n`)).toEqual([]);
  expect(findUnexplained([loss], `${start}\n${line}`)).toEqual([loss]);
});

test("hostile text is only data, and explains nothing", async () => {
  const marker = join(root, "a-shell-ran-this");

  const hostile = [
    `$(touch ${marker}) \`touch ${marker}\` ; touch ${marker} | "' \\ && touch ${marker}`,
    `"; touch ${marker}; echo "`,
    `$'\\n'\u2028\u0000\t::error::no\r\n::stop-commands::x`,
    `--output=${marker} -- .* (a+)+$ \${process.exit(0)}`,
    `<!-- ${"<!-- ".repeat(50_000)}`,
  ];

  const quoted = losses.map(
    (loss) => `${loss}, because "$(touch ${marker})" and \`touch ${marker}\``,
  );

  const long = `${"because no-order, ".repeat(60_000)}\n`;

  await loseBreaks();

  for (const text of [...hostile.slice(0, 4), long]) {
    expect(await checkLosses(text)).toEqual({ code: 1, missing: losses });
    expect(await checkLosses(`${text}\n${reasons.join("\n")}\n${text}`)).toEqual({
      code: 0,
      missing: [],
    });
  }

  expect(findUnexplained(losses, `${hostile[4]}\n${reasons.join("\n")}`)).toEqual(losses);
  expect(await checkLosses(quoted.join("\n"))).toEqual({ code: 0, missing: [] });
  expect(existsSync(marker)).toBe(false);
});

async function changeMain(files: Record<string, string>): Promise<void> {
  git("checkout", "main");
  await commit(files);
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("checkout", "lane");
}

const reportOf = (old: string, now: string, answer = "Not worse"): string =>
  `**${answer}.** Each step.\n\n- **old:** ${old}, core.wasm c0de\n- **new:** ${now}, core.wasm c0de\n`;

const room = "packages/room/src/room.ts";

async function checkTimed(line: string): Promise<{ code: number; output: string }> {
  describePull(`Faster\n\n${line}\n\n${claude}`);

  return check();
}

test("a change that can cost time needs a report or a reason", async () => {
  const main = git("rev-parse", "main");
  const seen = await commit({ [room]: "one\n" });

  expect(await checkTimed("It is not slower")).toMatchObject({
    code: 1,
    output: expect.stringContaining(
      `"${room}"\n\nCompare the two builds on a quiet machine: node lab/bench/time/main.ts ${main}\n`,
    ),
  });
  expect(await checkTimed("Not timed, because it only renames a type")).toMatchObject({ code: 0 });
  expect(await checkTimed("Not timed, because ...")).toMatchObject({ code: 1 });
  expect(await checkTimed(`Timed: ${page}`)).toMatchObject({ code: 1 });
  comment(reportOf(main, seen, "Worse"));

  const answer = `**Worse.** Timed ${seen} against ${main}: ${page}\n`;

  expect(await checkTimed(`Timed: ${page}`)).toMatchObject({
    code: 0,
    output: expect.stringContaining(answer),
  });
  expect(await readFile(summary, "utf8")).toMatch(new RegExp(`${RegExp.escape(answer)}$`, "u"));
  expect(await checkTimed(`Timed: ${page}\nTimed: ${laterPage}`)).toMatchObject({ code: 1 });
  expect(await checkTimed(`Not timed, because I am late\nTimed: ${page}`)).toMatchObject({
    code: 1,
    output: expect.stringContaining("It needs exactly one of the two"),
  });
  comment(reportOf(main, seen), { author_association: "NONE" });
  expect(await checkTimed(`Timed: ${page}`)).toMatchObject({ code: 1 });

  for (const [old, now, problem] of [
    [seen, main, "is no commit of this pull request"],
    ["1".repeat(40), seen, "nobody has its old build"],
  ] as const) {
    comment(reportOf(old, now));
    expect(await checkTimed(`Timed: ${page}`)).toMatchObject({
      code: 1,
      output: expect.stringContaining(problem),
    });
  }
});

test("the old build has the measured files of the place where the branch left main", async () => {
  const slow = git("rev-parse", "main");

  await changeMain({ [room]: "faster\n" });

  const fast = git("rev-parse", "main");

  await changeMain({ "README.md": "Hello you\n" });
  git("merge", "main");

  const seen = await commit({ [room]: "slower again\n" });

  comment(reportOf(slow, seen));
  expect(await checkTimed(`Timed: ${page}`)).toMatchObject({
    code: 1,
    output: expect.stringContaining(`where the timed commit left main: ["${room}"]`),
  });
  comment(reportOf(fast, seen));
  expect(await checkTimed(`Timed: ${page}`)).toMatchObject({ code: 0 });
});

test("a report counts until a file changes that can cost time", async () => {
  const main = git("rev-parse", "main");
  const seen = await commit({ [room]: "one\n" });

  comment(reportOf(main, seen));
  await commit({ "README.md": "Hello you\n", "packages/room/test/room.test.ts": "one\n" });
  await changeMain({ "packages/client/src/client.ts": "new on main\n" });
  git("merge", "--no-edit", "main");
  expect(await checkTimed(`Timed: ${page}`)).toMatchObject({ code: 0 });
  await commit({ [room]: "two\n" });
  expect(await checkTimed(`Timed: ${page}`)).toMatchObject({
    code: 1,
    output: expect.stringContaining("and these files changed after that"),
  });
});

test("a file that main deleted and we kept needs a new report", async () => {
  await changeMain({ [room]: "one\n" });
  git("merge", "main");

  const main = git("rev-parse", "main");
  const seen = await commit({ [room]: "two\n" });

  comment(reportOf(main, seen));
  git("checkout", "main");
  git("rm", room);
  await changeMain({ "README.md": "No more room\n" });
  expect(() => git("merge", "main")).toThrow("Command failed");
  await commit({ [room]: "two\n" });
  expect(await checkTimed(`Timed: ${page}`)).toMatchObject({
    code: 1,
    output: expect.stringContaining("and these files changed after that"),
  });
});

const budget = (syncs: number) => ({
  "lab/bench/budget.json": JSON.stringify({
    workloads: { edit: { "move a card": { why: "new", counts: { syncs } } } },
  }),
});

test("a number of the budget costs time only when it gets larger", async () => {
  await changeMain(budget(3));
  git("merge", "main");

  await commit(budget(2));
  expect(await checkTimed("Fewer syncs")).toMatchObject({ code: 0 });
  await commit(budget(4));
  expect(await checkTimed("More syncs")).toMatchObject({
    code: 1,
    output: expect.stringContaining('"lab/bench/budget.json"\n\nCompare the two builds'),
  });
});

test("it could not run when GitHub still names an older head", async () => {
  await commit({ "README.md": "Only this\n" });
  describePull(claude);

  const newest = await commit({ "docs/rules.md": "- R1. One\n" });

  expect(await check("7", { REVIEW_HEAD: newest })).toMatchObject({
    code: 2,
    output: expect.stringContaining(`this run is for ${newest}`),
  });
});

test("the summary of the job has the reason", async () => {
  await commit({ [room]: "one\n" });
  describePull(claude);
  expect(await check()).toMatchObject({ code: 1 });
  expect(await readFile(summary, "utf8")).toContain(`"${room}"`);
  await check("");
  expect(await readFile(summary, "utf8")).toContain("could not run: this checks one pull request");
});

test("it could not run without an answer, a pull request or the commits", async () => {
  await commit({ "docs/rules.md": "- R1. One\n" });
  expect(await check("")).toMatchObject({ code: 2 });
  expect(await check()).toMatchObject({ code: 2 });
  answers.set("/repos/uinaf/sanguine/pulls/7", { status: 500, body: {} });
  expect(await check()).toMatchObject({ code: 2 });
  describePull(claude);

  const gone = "1".repeat(40);

  answers.set("/repos/uinaf/sanguine/pulls/7", {
    status: 200,
    body: { number: 7, body: claude, base: { ref: "main" }, head: { sha: gone } },
  });
  expect(await check("7", { REVIEW_HEAD: gone })).toMatchObject({
    code: 2,
    output: expect.stringContaining(`does not have ${gone}`),
  });
  describePull(claude);
  git("update-ref", "-d", "refs/remotes/origin/main");
  expect(await check()).toMatchObject({
    code: 2,
    output: expect.stringContaining("whole history"),
  });
});

function read(text: string): Array<string> {
  return readTimed(text, "uinaf/sanguine", 7).map(({ url }) => url);
}

test("only a visible link to this pull request is read", () => {
  expect(read(`Timed: ${page}`)).toEqual([page]);
  expect(read(`<!-- Timed: ${page} -->`)).toEqual([]);
  expect(read(`<!--\nTimed: ${page}\n`)).toEqual([]);
  expect(read(`Timed: ${page.replace("/7#", "/8#")}`)).toEqual([]);
  expect(read(`Timed: ${page.replace("github.com", "github.com.example")}`)).toEqual([]);
});
