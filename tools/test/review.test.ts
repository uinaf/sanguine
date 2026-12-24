import { execFile, execFileSync } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { number, object, parse } from "valibot";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";

import { findUnexplained, isGuarded, readLinks } from "../review-policy.ts";

const day = "2026-01-01T00:00:00Z";
const script = join(import.meta.dirname, "../review.ts");
const page = "https://github.com/uinaf/sanguine/pull/7#issuecomment-1";
const laterPage = page.replace(/1$/u, "2");
const claude = "<sub>Written by an AI agent (OpenCode, claude-opus-5-6)</sub>";
const gpt = "<sub>Written by an AI agent (OpenCode, gpt-6.3-astra-medium)</sub>";

function say(seen: string, verdict = "ready", signature = gpt): string {
  return `Reviewed: ${seen}\nVerdict: ${verdict}\n\nWhat I read\n\n---\n\n${signature}\n`;
}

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
  changes: { author_association?: string; html_url?: string; created_at?: string } = {},
  id = 1,
): void {
  answers.set(`/repos/uinaf/sanguine/issues/comments/${id}`, {
    status: 200,
    body: {
      body: text,
      user: { login: "reviewer" },
      author_association: "MEMBER",
      html_url: page,
      created_at: `2026-01-0${id}T00:00:00Z`,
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

test("a change without guarded files needs no review", async () => {
  await commit({ "README.md": "Hello you\n" });
  describePull(claude);
  expect(await check()).toMatchObject({ code: 0 });
});

test("a commit without a good signature is named on every page, also without guarded files", async () => {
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

test("a guarded change without a link is refused, and the file is named", async () => {
  await commit({ "docs/rules.md": "- R1. One\n" });
  describePull(claude);
  expect(await check()).toMatchObject({
    code: 1,
    output: expect.stringContaining('"docs/rules.md"'),
  });
});

test("a guarded file that only moved away needs a review", async () => {
  git("mv", "docs/rules.md", "old.md");
  await commit({});
  describePull(claude);
  expect(await check()).toMatchObject({ code: 1 });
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
  comment(say(await commit(patch("breaks/no-license", "same-canvas"))));
}

async function checkLosses(text: string): Promise<{ code: number; missing: Array<string> }> {
  describePull(`${text}\n\nReview: ${page}\n${claude}`);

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
  comment(say(await commit(patch("breaks/no-license", "licenses-fit"))));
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

test("hostile text is only data, and changes no verdict but its own", async () => {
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

test("a review by another model family of the last guarded change counts", async () => {
  const seen = await commit({ "docs/rules.md": "- R1. One\n" });

  comment(say(seen).replaceAll("\n", "\r\n"));
  describePull(`What it does\r\n\r\nReview: ${page}\r\n\r\n${claude}`);
  expect(await check()).toMatchObject({
    code: 0,
    output: expect.stringContaining(`Reviewed by reviewer with gpt-6.3-astra-medium at ${seen}`),
  });
});

async function changeMain(files: Record<string, string>): Promise<void> {
  git("checkout", "main");
  await commit(files);
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("checkout", "lane");
}

function rules(changes: Record<number, string> = {}): string {
  return Array.from({ length: 12 }, (_, at) => `${changes[at] ?? `- R${at}. Rule`}\n`).join("");
}

function link(seen: string): void {
  comment(say(seen));
  describePull(`Review: ${page}\n${claude}`);
}

const keptReview = { code: 0, output: expect.stringContaining("Reviewed by reviewer") };

const staleReview = {
  code: 1,
  output: expect.stringContaining("guarded files changed after that"),
};

test("a clean merge of main with other guarded changes keeps the review", async () => {
  await changeMain({ "docs/rules.md": rules() });
  git("merge", "main");

  const seen = await commit({ "docs/rules.md": rules({ 6: "- R6. Ours" }) });

  await changeMain({
    "docs/rules.md": rules({ 0: "- R0. Theirs\n- New", 4: "- R4. Theirs" }),
    "model/SPEC.md": "new on main\n",
  });
  git("merge", "--no-edit", "main");
  link(seen);
  expect(await check()).toMatchObject(keptReview);
});

test("main that moved on without a merge keeps the review", async () => {
  const seen = await commit({ "docs/rules.md": "- R1. Ours\n" });

  await changeMain({ "docs/rules.md": "- R1. Theirs\n" });
  link(seen);
  expect(await check()).toMatchObject(keptReview);
});

test.each([
  ["both sides", "- R1. Both\n"],
  ["our side", "- R1. Ours\n"],
])("a conflict in a guarded file that is fixed with %s needs a new review", async (_, fixed) => {
  const seen = await commit({ "docs/rules.md": "- R1. Ours\n" });

  await changeMain({ "docs/rules.md": "- R1. Theirs\n" });
  expect(() => git("merge", "main")).toThrow("Command failed");
  await commit({ "docs/rules.md": fixed });
  link(seen);
  expect(await check()).toMatchObject(staleReview);
});

test("a guarded file that main deleted and we kept needs a new review", async () => {
  const seen = await commit({ "docs/rules.md": "- R1. Ours\n" });

  git("checkout", "main");
  git("rm", "docs/rules.md");
  await changeMain({ "README.md": "No more rules\n" });
  expect(() => git("merge", "main")).toThrow("Command failed");
  await commit({ "docs/rules.md": "- R1. Ours\n" });
  link(seen);
  expect(await check()).toMatchObject(staleReview);
});

test("a conflict in another file keeps the review", async () => {
  const seen = await commit({ "docs/rules.md": "- R1. Ours\n", "README.md": "Ours\n" });

  await changeMain({ "README.md": "Theirs\n" });
  expect(() => git("merge", "main")).toThrow("Command failed");
  await commit({ "README.md": "Both\n" });
  link(seen);
  expect(await check()).toMatchObject(keptReview);
});

test("a merge of main that also edits a guarded file needs a new review", async () => {
  const seen = await commit({ "docs/rules.md": "- R1. Ours\n" });

  await changeMain({ "model/SPEC.md": "new on main\n" });
  git("merge", "--no-commit", "--no-ff", "main");
  await commit({ "model/SPEC.md": "not what main says\n" });
  link(seen);
  expect(await check()).toMatchObject(staleReview);
});

test("a commit after the review that changes only another file keeps the review", async () => {
  const seen = await commit({ "docs/rules.md": "- R1. One\n" });

  await commit({ "README.md": "Hello you\n", "lab/server.ts": "export {};\n" });
  link(seen);
  expect(await check()).toMatchObject(keptReview);
});

test("the same line at another place needs a new review", async () => {
  await changeMain({ "docs/rules.md": rules() });
  git("merge", "main");

  const seen = await commit({ "docs/rules.md": rules({ 2: "- R2. Rule\n- Except on Sunday" }) });

  await commit({ "docs/rules.md": rules({ 9: "- R9. Rule\n- Except on Sunday" }) });
  link(seen);
  expect(await check()).toMatchObject(staleReview);
});

test("a review of a commit that is no longer in the branch does not count", async () => {
  const seen = await commit({ "docs/rules.md": "- R1. One\n" });

  git("reset", "--hard", "main");
  await commit({ "docs/rules.md": "- R1. One\n", "README.md": "Again\n" });
  link(seen);
  expect(await check()).toMatchObject({
    code: 1,
    output: expect.stringContaining("After a rebase, ask for a new review"),
  });
});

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

const budget = (syncs: number) => ({
  "lab/bench/budget.json": JSON.stringify({
    workloads: { edit: { "move a card": { why: "new", counts: { syncs } } } },
  }),
});

test("a number of the budget costs time only when it gets larger", async () => {
  await changeMain(budget(3));
  git("merge", "main");

  comment(say(await commit(budget(2))));
  expect(await checkTimed(`Review: ${page}`)).toMatchObject({ code: 0 });
  comment(say(await commit(budget(4))));
  expect(await checkTimed(`Review: ${page}`)).toMatchObject({
    code: 1,
    output: expect.stringContaining('"lab/bench/budget.json"\n\nCompare the two builds'),
  });
});

test("a guarded change after the review needs a new one", async () => {
  const seen = await commit({ "docs/rules.md": "- R1. One\n" });

  await commit({ "docs/rules.md": "- R1. Zero\n" });
  comment(say(seen));
  describePull(`Review: ${page}\n${claude}`);
  expect(await check()).toMatchObject({
    code: 1,
    output: expect.stringContaining("guarded files changed after that"),
  });
});

test.each([
  [
    "of the same model family",
    claude.replace("opus-5-6", "sonnet-5-6"),
    {},
    "is of the same model family as the author",
  ],
  ["without a signature", "Looks good", {}, "is not the signature of an AI agent"],
  ["of an unknown family", gpt.replace("gpt", "other"), {}, "is not in tools/review-policy.ts"],
  ["by an outsider", gpt, { author_association: "CONTRIBUTOR" }, "is not a member"],
  [
    "on another pull request",
    gpt,
    { html_url: page.replace("/7#", "/8#") },
    "this pull request has no such comment",
  ],
])("a review %s does not count", async (_, signature, changes, problem) => {
  const seen = await commit({ "docs/rules.md": "- R1. One\n" });

  comment(say(seen, "ready", signature), changes);
  describePull(`Review: ${page}\n${claude}`);
  expect(await check()).toMatchObject({ code: 1, output: expect.stringContaining(problem) });
});

test("a review of a commit that is not in the pull request does not count", async () => {
  await commit({ "docs/rules.md": "- R1. One\n" });
  describePull(`Review: ${page}\n${claude}`);
  comment(say(git("rev-parse", "main")));
  expect(await check()).toMatchObject({
    code: 1,
    output: expect.stringContaining("is no commit of this pull request"),
  });
});

test.each<[string, (seen: string) => string, string]>([
  ["no Reviewed line", (seen) => `I read ${seen}\nVerdict: ready\n${gpt}`, 'one line "Reviewed'],
  ["two Reviewed lines", (seen) => `Reviewed: ${seen}\n${say(seen)}`, 'one line "Reviewed'],
  ["a short id", (seen) => say(seen.slice(0, 12)), 'one line "Reviewed'],
  ["a quoted Reviewed line", (seen) => say(seen).replace("Rev", "> Rev"), 'one line "Reviewed'],
  ["no verdict", (seen) => `Reviewed: ${seen}\n${gpt}`, 'one line "Verdict'],
  ["two verdicts", (seen) => `Verdict: ready\n${say(seen)}`, 'one line "Verdict'],
  ["another verdict", (seen) => say(seen, "ready, I think"), 'one line "Verdict'],
  ["a quoted signature", (seen) => say(seen, "ready", `> ${gpt}`), "is not the signature"],
  ["words after the signature", (seen) => `${say(seen)}\nNot mine`, "is not the signature"],
  ["a hidden signature", (seen) => say(seen, "ready", `<!--\n${gpt}`), "is not the signature"],
])("a comment with %s does not count", async (_, write, problem) => {
  const seen = await commit({ "docs/rules.md": "- R1. One\n" });

  comment(write(seen));
  describePull(`Review: ${page}\n${claude}`);
  expect(await check()).toMatchObject({ code: 1, output: expect.stringContaining(problem) });
});

test("a review that needs changes does not count until a newer one is ready", async () => {
  const seen = await commit({ "docs/rules.md": "- R1. One\n" });
  const both = `Review: ${page}\nReview: ${laterPage}\n${claude}`;

  comment(say(seen, "changes needed"));
  describePull(`Review: ${page}\n${claude}`);
  expect(await check()).toMatchObject({
    code: 1,
    output: expect.stringContaining('it says "changes needed"'),
  });
  describePull(both);
  comment(say(seen), {}, 2);
  expect(await check()).toMatchObject({ code: 0 });
  comment(say(seen));
  comment(say(seen, "changes needed"), {}, 2);
  expect(await check()).toMatchObject({ code: 1 });
});

test.each<[string, (seen: string) => string, string]>([
  ["has words after its signature", (seen) => `${say(seen)}\nNot mine`, "is not the signature"],
  ["has two verdicts", (seen) => `Verdict: ready\n${say(seen)}`, 'one line "Verdict'],
  ["is of the author's family", (seen) => say(seen, "ready", claude), "same model family"],
  ["read another commit", () => say("0".repeat(40)), "is no commit of this pull request"],
])("an older ready review does not count when the newest one %s", async (_, write, problem) => {
  const seen = await commit({ "docs/rules.md": "- R1. One\n" });

  comment(say(seen));
  comment(write(seen), {}, 2);

  for (const links of [
    [page, laterPage],
    [laterPage, page],
  ]) {
    describePull(`${links.map((each) => `Review: ${each}`).join("\n")}\n${claude}`);
    expect(await check()).toMatchObject({ code: 1, output: expect.stringContaining(problem) });
  }
});

test("an older ready review does not count when a linked one is gone or has the same time", async () => {
  const seen = await commit({ "docs/rules.md": "- R1. One\n" });

  comment(say(seen));
  describePull(`Review: ${page}\nReview: ${laterPage}\n${claude}`);
  expect(await check()).toMatchObject({
    code: 1,
    output: expect.stringContaining("no such comment"),
  });
  comment(say(seen, "changes needed"), { created_at: day }, 2);
  expect(await check()).toMatchObject({
    code: 1,
    output: expect.stringContaining("have the same time"),
  });
});

test("a link that is there twice is named as that", async () => {
  comment(say(await commit({ "docs/rules.md": "- R1. One\n" })));
  describePull(`Review: ${page}\nReview: ${page}\n${claude}`);
  expect(await check()).toMatchObject({
    code: 1,
    output: expect.stringContaining(`${page} is linked twice`),
  });
});

test("a review that needs changes counts after a newer answer that names it", async () => {
  const seen = await commit({ "docs/rules.md": "- R1. One\n" });
  const answer = `Settles: ${page}\n\nBoth findings are accepted as they are`;

  comment(say(seen, "changes needed"));
  describePull(`Review: ${page}\r\nSettled: ${laterPage}\r\n\r\n${claude}`);
  comment(answer, {}, 2);
  expect(await check()).toMatchObject(keptReview);
  await commit({ "docs/rules.md": "- R1. Zero\n" });
  describePull(`Review: ${page}\nSettled: ${laterPage}\n${claude}`);
  expect(await check()).toMatchObject(staleReview);
});

test.each<[string, (seen: string) => string, { author_association?: string; created_at?: string }]>(
  [
    ["that names no review", () => "Drafting a response now.", {}],
    ["to another review", () => `Settles: ${laterPage}`, {}],
    ["with two reviews", () => `Settles: ${page}\nSettles: ${laterPage}`, {}],
    ["that is a review", (seen) => `Settles: ${page}\n${say(seen, "changes needed")}`, {}],
    ["with a verdict", () => `Settles: ${page}\nVerdict: ready`, {}],
    ["of an outsider", () => `Settles: ${page}`, { author_association: "NONE" }],
    ["that is older", () => `Settles: ${page}`, { created_at: "2025-12-31T00:00:00Z" }],
  ],
)("an answer %s settles nothing", async (_, write, changes) => {
  const seen = await commit({ "docs/rules.md": "- R1. One\n" });

  comment(say(seen, "changes needed"));
  comment(write(seen), changes, 2);
  describePull(`Review: ${page}\nSettled: ${laterPage}\n${claude}`);
  expect(await check()).toMatchObject({
    code: 1,
    output: expect.stringContaining('it says "changes needed"'),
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

test("the summary of the job has the reason, and an example that counts as it is", async () => {
  await commit({ "docs/rules.md": "- R1. One\n" });

  comment("Looks good");
  describePull(`Review: ${page}\n${claude}`);
  expect(await check()).toMatchObject({ code: 1 });

  const text = await readFile(summary, "utf8");

  expect(text).toContain("is not the signature of an AI agent");
  expect(text).toContain('"docs/rules.md"');

  const [, ofReviewer = "", ofAuthor = ""] =
    /its last line:\n\n(.*?)\n\nCopy .*? of its author:\n\n(.*?)\n~~~~/su.exec(text) ?? [];

  comment(ofReviewer);
  describePull(ofAuthor.replace("NUMBER", "1"));
  expect(await check()).toMatchObject(keptReview);
  await check("");
  expect(await readFile(summary, "utf8")).toContain("could not run: only a run for a pull request");
});

test("the text of the pull request must say who wrote it", async () => {
  const seen = await commit({ "docs/rules.md": "- R1. One\n" });

  comment(say(seen));
  describePull(`Review: ${page}`);
  expect(await check()).toMatchObject({
    code: 1,
    output: expect.stringContaining("does not say who wrote it"),
  });
  describePull(`${claude}\n\nReview: ${page}`);
  expect(await check()).toMatchObject({
    code: 1,
    output: expect.stringContaining("does not say who wrote it"),
  });
  describePull(`Review: ${page}\n\nWritten by a person`);
  expect(await check()).toMatchObject({ code: 0 });
});

test("a deleted review does not count", async () => {
  await commit({ "docs/rules.md": "- R1. One\n" });
  describePull(`Review: ${page}\n${claude}`);
  expect(await check()).toMatchObject({
    code: 1,
    output: expect.stringContaining("no such comment"),
  });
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
  return readLinks(text, "uinaf/sanguine", 7).map(({ review }) => review.url);
}

test("only a visible link to this pull request is read", () => {
  expect(read(`Review: ${page}`)).toEqual([page]);
  expect(read(`<!-- Review: ${page} -->`)).toEqual([]);
  expect(read(`<!--\nReview: ${page}\n`)).toEqual([]);
  expect(read(`Review: ${page.replace("/7#", "/8#")}`)).toEqual([]);
  expect(read(`Review: ${page.replace("github.com", "github.com.example")}`)).toEqual([]);
});

test.each([
  "docs/rules.md",
  "AGENTS.md",
  "CLAUDE.md",
  "packages/room/AGENTS.md",
  "model/SPEC.md",
  "model/.hidden/plan.ts",
  "lab/guard/breaks/a.patch",
  "lab/guard/.hidden",
  "lab/sim/src/judge.ts",
  "lab/sim/package.json",
  "lab/budget.json",
  "lab/bench/budgets/messages.json",
  "lab/bench/budget",
  "lab/bench/main.ts",
  "lab/bench/README.md",
  "packages/canvas/src/budget.ts",
  "packages/room/test/budget.test.ts",
  "packages/core/test/limits.test.ts",
  "packages/core/test/sizes.test.ts",
  "packages/room/test/memory.test.ts",
  "packages/room/src/limits/groups.ts",
  "proto/limits.proto",
  "proto/v1/sanguine.proto",
  "proto/frozen/v1/limits.proto",
  "packages/access/src/pass.ts",
  "packages/frames/package.json",
  "packages/frames/src/a-new-file.ts",
  "blood/core/access.blood",
  "packages/room/src/access",
  "packages/room/test/access.test.ts",
  ".github/workflows/release.yml",
  ".gitignore",
  "package.json",
  "pnpm-workspace.yaml",
  "vite.config.ts",
  "blood/vite.config.ts",
  "packages/room/tsconfig.json",
  "tools/a-new-tool.ts",
  "tools/licenses.ts",
  "tools/blood-lint/src/rule.ts",
  "tools/schema/src/main.ts",
  "tools/schema/src/blood.ts",
  "tools/schema/src/a-new-file.ts",
  "tools/schema/strict/read.ts",
  "tools/schema/test/codec.test.ts",
  "tools/schema/src/releases.ts",
  "tools/schema/src/model.ts",
  "tools/schema/test/heavy.ts",
  "tools/schema/test/memory.test.ts",
  "tools/lab-budget.ts",
  "tools/lab-process.ts",
  "tools/test/licenses.test.ts",
])("%s is guarded", (path) => {
  expect([path].filter(isGuarded)).toEqual([path]);
});

test.each([
  "README.md",
  "blood/wasm/README.md",
  "pnpm-lock.yaml",
  "packages/core/package.json",
  "packages/core/src/core.ts",
  "packages/core/test/refusals.test.ts",
  "packages/room/test/room.test.ts",
  "packages/room/src/accessible.ts",
  "packages/room/src/resize.ts",
  "packages/frames-of-a-film/src/main.ts",
  "blood/core/document.blood",
  "proto/gen/v1.ts",
  "lab/page/page.ts",
  "lab/server.ts",
  "lab/storage.ts",
  "lab/test/browser.test.ts",
  "lab/panel/src/film.ts",
  "tools/lab.ts",
])("%s is not guarded", (path) => {
  expect([path].filter(isGuarded)).toEqual([]);
});
