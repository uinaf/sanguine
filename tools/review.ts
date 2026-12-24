import { execFile } from "node:child_process";
import { appendFile } from "node:fs/promises";
import { promisify } from "node:util";

import {
  array,
  boolean,
  type GenericSchema,
  type InferOutput,
  literal,
  nullable,
  number,
  object,
  optional,
  parse,
  pipe,
  regex,
  safeParse,
  string,
} from "valibot";

import { thisCheckout } from "./checkout.ts";
import { CouldNotRun, exit, runMain } from "./exit.ts";
import {
  type Break,
  type Entry,
  findLosses,
  findUnexplained,
  isAnswer,
  isGuarded,
  isInsider,
  type Link,
  type Post,
  readBreaks,
  readLinks,
  readReview,
  readTimed,
} from "./review-policy.ts";
import { isCostly, readReport } from "./timed-policy.ts";

const run = promisify(execFile);
const requestLimitMs = 30_000;
const listLimit = 250;
const pageSize = 100;

const Commit = pipe(string(), regex(/^[0-9a-f]{40}$/u));

const Pull = object({
  number: number(),
  body: nullable(string(), ""),
  base: object({ ref: string() }),
  head: object({ sha: Commit }),
});

type Change = {
  pull: number;
  body: string;
  /** Where the branch left main. */
  main: string;
  head: string;
  own: ReadonlySet<string>;
  paths: ReadonlyArray<string>;
};

const Commits = array(
  object({
    sha: Commit,
    commit: object({ verification: object({ verified: boolean(), reason: string() }) }),
  }),
);

const StoppedWith1 = object({ code: literal(1), stdout: string() });

const Answer = object({
  body: string(),
  user: object({ login: string() }),
  author_association: string(),
  html_url: string(),
  created_at: optional(string()),
  submitted_at: optional(string()),
});

const api = process.env["GITHUB_API_URL"] ?? "https://api.github.com";
const repository = process.env["GITHUB_REPOSITORY"] ?? "uinaf/sanguine";
const token = process.env["GITHUB_TOKEN"];

async function ask<Schema extends GenericSchema>(
  path: string,
  schema: Schema,
): Promise<InferOutput<Schema> | undefined> {
  const response = await fetch(`${api}/repos/${repository}/${path}`, {
    signal: AbortSignal.timeout(requestLimitMs),
    headers: {
      accept: "application/vnd.github+json",
      ...(token === undefined ? null : { authorization: `Bearer ${token}` }),
    },
  }).catch((error: unknown) => {
    throw new CouldNotRun(`GitHub did not answer for ${path}`, { cause: error });
  });

  if (response.status === 404) {
    return undefined;
  }

  if (!response.ok) {
    throw new CouldNotRun(`GitHub answered ${response.status} for ${path}`);
  }

  return parse(schema, await response.json());
}

async function listCommits(pull: number, own: ReadonlySet<string>): Promise<InferOutput<typeof Commits>> {
  if (own.size > listLimit) {
    throw new CouldNotRun(
      `this pull request has ${own.size} commits, and GitHub lists only the first ${listLimit}, so nobody can see if all are signed. Put the change on a new branch with fewer commits, and open a new pull request`,
    );
  }

  const commits: InferOutput<typeof Commits> = [];

  for (let page = 1; page <= Math.ceil((listLimit + 1) / pageSize); page += 1) {
    const path = `pulls/${pull}/commits?per_page=${pageSize}&page=${page}`;
    const more = (await ask(path, Commits)) ?? [];

    commits.push(...more);

    if (more.length < pageSize) {
      break;
    }
  }

  const listed = new Set(commits.map(({ sha }) => sha));
  const others = [...own.symmetricDifference(listed)].map((sha) => sha.slice(0, 8));

  if (own.size === 0 || others.length > 0) {
    throw new CouldNotRun(
      `Git and GitHub do not name the same commits for this pull request. Git has ${own.size}, GitHub has ${listed.size}, and only one of them has: ${others.join(", ") || "none"}. Start this run again`,
    );
  }

  return commits;
}

function describeUnsigned(unsigned: InferOutput<typeof Commits>): string {
  return [
    `GitHub does not accept the signature of ${unsigned.length} commits, so it will refuse to merge this pull request:`,
    ...unsigned.map(({ sha, commit }) => `  ${sha.slice(0, 8)} ${commit.verification.reason}`),
    "",
    "Put the same content into a signed commit on a new branch from main, and open a new pull request. Do not force-push this branch. A review of the old commits does not count for the new one.",
  ].join("\n");
}

async function git(...args: Array<string>): Promise<string> {
  try {
    const { stdout } = await run("git", args, {
      cwd: process.argv[3] ?? thisCheckout().root,
      maxBuffer: 256 * 1024 * 1024,
    });

    return stdout;
  } catch (error) {
    throw new CouldNotRun(`git ${args.join(" ")} failed. Fetch the whole history first`, {
      cause: error,
    });
  }
}

async function gitOr1(...args: Array<string>): Promise<string> {
  try {
    return await git(...args);
  } catch (error) {
    const stopped = safeParse(StoppedWith1, error instanceof Error ? error.cause : undefined);

    if (stopped.success) {
      return stopped.output.stdout;
    }

    throw error;
  }
}

async function listBreaks(commit: string): Promise<Array<Break>> {
  const options = ["-G", "-z", "--text", "--no-color", "--no-line-number", "--no-column"];
  const folders = ["lab/guard/breaks", "lab/guard/controls"];

  return readBreaks(await gitOr1("grep", ...options, "-e", "^Promise: ", commit, "--", ...folders));
}

async function mergeAgain(commit: string, main: string): Promise<Array<string>> {
  const args = ["merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", commit, main];

  return (await gitOr1(...args)).split("\0");
}

const listChanged = async (from: string, to: string): Promise<Array<string>> =>
  (await git("diff", "--name-only", "--no-renames", "-z", from, to))
    .split("\0")
    .filter((path) => path !== "");

async function listLater(
  commit: string,
  { main, head }: Change,
): Promise<{ tree: string; paths: Array<string> }> {
  const [tree = "", ...conflicts] = await mergeAgain(commit, main);
  const changed = await listChanged(tree, head);

  return { tree, paths: [...new Set([...conflicts, ...changed])].filter((path) => path !== "") };
}

const readAt = (revision: string, path: string): Promise<string> =>
  gitOr1(
    ...["grep", "-h", "--text", "--no-color", "--no-line-number", "--no-column", "-e", ""],
    ...[revision, "--", path],
  );

async function listCostly(
  from: string,
  to: string,
  paths: ReadonlyArray<string>,
): Promise<Array<string>> {
  const found = await Promise.all(
    paths.map((path) =>
      isCostly(path, () => Promise.all([readAt(from, path), readAt(to, path)])),
    ),
  );

  return paths.filter((_, at) => found[at]);
}

async function readPost(pull: number, { kind, id }: Link): Promise<Post | undefined> {
  const answer = await ask(
    kind === "comment" ? `issues/comments/${id}` : `pulls/${pull}/reviews/${id}`,
    Answer,
  );

  return answer?.html_url.toLowerCase().includes(`/pull/${pull}#`) === true
    ? {
        login: answer.user.login,
        association: answer.author_association,
        text: answer.body,
        date: answer.created_at ?? answer.submitted_at ?? "",
      }
    : undefined;
}

async function isSettled(
  pull: number,
  { review, settled }: Entry,
  since: string,
): Promise<boolean> {
  const answer = settled === undefined ? undefined : await readPost(pull, settled);

  return answer !== undefined && answer.date > since && isAnswer(answer, review.url);
}

async function checkReview(
  entry: Entry,
  post: Post,
  change: Change,
): Promise<{ problem: string } | { model: string; commit: string }> {
  const review = readReview(post, change.body);

  if ("problem" in review) {
    return review;
  }

  const { model, commit, isReady } = review;

  if (!change.own.has(commit)) {
    return {
      problem: `it read ${commit}, and that is no commit of this pull request. After a rebase, ask for a new review`,
    };
  }

  if (!isReady && !(await isSettled(change.pull, entry, post.date))) {
    return {
      problem: `it says "changes needed". Link a newer review that says ready. Or put "Settled: LINK" under its line, with the link to a newer comment of a member that answers the findings. That comment has the line "Settles: ${entry.review.url}", and no line "Reviewed:" or "Verdict:"`,
    };
  }

  const unreviewed = (await listLater(commit, change)).paths.filter((path) => isGuarded(path));

  if (unreviewed.length > 0) {
    return {
      problem: `it read ${commit}, and guarded files changed after that. Ask for a new review of ${JSON.stringify(unreviewed)}`,
    };
  }

  return { model, commit };
}

async function checkNewest(
  entries: Array<Entry>,
  change: Change,
): Promise<string | undefined> {
  const found: Array<{ entry: Entry; post: Post }> = [];

  for (const entry of entries) {
    const post = await readPost(change.pull, entry.review);

    if (post === undefined) {
      return `${entry.review.url} does not count: this pull request has no such comment`;
    }

    found.push({ entry, post });
  }

  const [newest, second] = found.toSorted((left, right) =>
    right.post.date.localeCompare(left.post.date),
  );

  if (newest === undefined) {
    return "The text of the pull request links no review";
  }

  const { entry, post } = newest;

  if (second?.entry.review.url === entry.review.url) {
    return `${entry.review.url} is linked twice. Keep one line "Review:" for it`;
  }

  if (second?.post.date === post.date) {
    return `${entry.review.url} and ${second.entry.review.url} have the same time, so nobody knows which one is the newest. Link only one of them`;
  }

  const result = await checkReview(entry, post, change);

  if ("problem" in result) {
    return `${entry.review.url} does not count: ${result.problem}`;
  }

  console.log(
    `Reviewed by ${post.login} with ${result.model} at ${result.commit}: ${entry.review.url}`,
  );

  return undefined;
}

async function checkReport(link: Link, change: Change): Promise<string | undefined> {
  const { pull, main, own, head } = change;
  const post = await readPost(pull, link);
  const report = post === undefined || !isInsider(post) ? undefined : readReport(post.text);

  if (report === undefined) {
    return "a member must write it here, with exactly one report of two different builds, and the head of the report before any HTML or code block";
  }

  const { old, new: timed, answer } = report;

  if (!own.has(timed)) {
    return `it timed ${timed}, and that is no commit of this pull request`;
  }

  const fork = (await git("merge-base", main, timed)).trim();

  if ((await gitOr1("rev-parse", "--verify", "--quiet", `${old}^{commit}`)) === "") {
    return `nobody has its old build ${old}. Compare with ${fork}, where the timed commit left main`;
  }

  const other = await listCostly(old, fork, await listChanged(old, fork));

  if (other.length > 0) {
    return `its old build ${old} has other code than ${fork}, where the timed commit left main: ${JSON.stringify(other)}`;
  }

  const { tree, paths } = await listLater(timed, change);
  const later = await listCostly(tree, head, paths);

  if (later.length > 0) {
    return `it timed ${timed}, and these files changed after that: ${JSON.stringify(later)}`;
  }

  const text = `**${answer}.** Timed ${timed} against ${old}: ${link.url}`;

  console.log(text);
  await summarize(`${text}\n`);

  return undefined;
}

async function checkTime(change: Change): Promise<string | undefined> {
  const { pull, body, main, head, paths } = change;
  const slower = await listCostly(main, head, paths);

  if (slower.length === 0) {
    return undefined;
  }

  const links = readTimed(body, repository, pull);
  const hasReason = findUnexplained(["Not timed"], body).length === 0;
  const [link] = links;

  if (links.length + Number(hasReason) !== 1) {
    return describeUntimed(
      slower,
      `The text of the pull request has ${links.length} lines "Timed:" with a link to one of its own comments, and ${hasReason ? "a" : "no"} line "Not timed, because". It needs exactly one of the two`,
      pull,
    );
  }

  const problem = link === undefined ? undefined : await checkReport(link, change);

  return problem === undefined
    ? undefined
    : describeUntimed(slower, `${link?.url} does not count: ${problem}`, pull);
}

async function summarize(markdown: string): Promise<void> {
  const summary = process.env["GITHUB_STEP_SUMMARY"];

  if (summary !== undefined) {
    await appendFile(summary, markdown);
  }
}

const explain = (text: string): Promise<void> => summarize(`~~~~text\n${text}\n~~~~\n`);

async function fail(text: string): Promise<number> {
  console.error(text);
  await explain(text);

  return exit.failed;
}

function describeNeed(paths: Array<string>, problem: string, url: string, head: string): string {
  return [
    problem,
    `${paths.length} guarded files changed, and they need a review from an agent of another model family:`,
    ...paths.map((path) => `  ${JSON.stringify(path)}`),
    "",
    "The comment of the reviewer has these lines, and the signature is its last line:",
    "",
    `Reviewed: ${head}`,
    "Verdict: ready",
    "",
    "<sub>Written by an AI agent (OpenCode, gpt-6.3-astra-medium)</sub>",
    "",
    'Copy the link of that comment. Put in the real agents and models, or "Written by a person" if a person wrote the pull request.',
    "",
    "The text of the pull request has a line with the link, and ends with the signature of its author:",
    "",
    `Review: ${url}#issuecomment-NUMBER`,
    "",
    "<sub>Written by an AI agent (OpenCode, claude-opus-5-6)</sub>",
  ].join("\n");
}

function describeUntimed(paths: Array<string>, problem: string, pull: number): string {
  return [
    problem,
    `${paths.length} files changed that can cost time or memory:`,
    ...paths.map((path) => `  ${JSON.stringify(path)}`),
    "",
    "Compare the two builds on a quiet machine: node lab/bench/time/main.ts main",
    "Post the report as a comment, and put a line with its link into the text of the pull request:",
    "",
    `Timed: https://github.com/${repository}/pull/${pull}#issuecomment-NUMBER`,
    "",
    "Or say there, before any HTML or code block, why the change needs no run:",
    "",
    "Not timed, because ...",
  ].join("\n");
}

function describeUnexplained(losses: Array<string>): string {
  return [
    "This pull request takes away what the guard proved. Its text needs these lines, each with a reason, before any HTML or code block:",
    "",
    ...losses.map((loss) => `${loss}, because ...`),
    "",
    "A renamed break counts as removed. A moved one now belongs to another promise.",
  ].join("\n");
}

async function checkGuarded(change: Change): Promise<string | undefined> {
  const { pull, body, main, head } = change;
  const paths = change.paths.filter((path) => isGuarded(path));

  if (paths.length === 0) {
    console.log("No guarded file changed, so this needs no review from another model family");

    return undefined;
  }

  const losses = findLosses(await listBreaks(main), await listBreaks(head));
  const unexplained = findUnexplained(losses, body);

  if (unexplained.length > 0) {
    return describeUnexplained(unexplained);
  }

  for (const loss of losses) {
    console.log(`Explained in the text: ${loss}`);
  }

  const problem = await checkNewest(readLinks(body, repository, pull), change);
  const url = `https://github.com/${repository}/pull/${pull}`;

  return problem === undefined ? undefined : describeNeed(paths, problem, url, head);
}

async function review(): Promise<number> {
  const wanted = process.argv[2] ?? "";

  if (!/^[1-9]\d*$/u.test(wanted)) {
    throw new CouldNotRun(
      "only a run for a pull request can prove a review. Give the number of the pull request",
    );
  }

  const pull = await ask(`pulls/${wanted}`, Pull);

  if (pull === undefined) {
    throw new CouldNotRun(`there is no pull request ${wanted}`);
  }

  const head = pull.head.sha;
  const started = process.env["REVIEW_HEAD"] ?? head;

  if (started !== head) {
    throw new CouldNotRun(
      `this run is for ${started}, but GitHub names ${head} as the head. Wait for the run of the newest commit, or start this one again`,
    );
  }

  await git("cat-file", "-e", `${head}^{commit}`).catch((cause: unknown) => {
    throw new CouldNotRun(
      `this clone does not have ${head}, the head of the pull request. Run: git fetch origin pull/${pull.number}/head`,
      { cause },
    );
  });

  const base = `refs/remotes/origin/${pull.base.ref}`;
  const listed = (await git("rev-list", `${base}..${head}`)).split("\n");
  const own = new Set(listed.filter((sha) => sha !== ""));
  const commits = await listCommits(pull.number, own);
  const unsigned = commits.filter(({ commit }) => !commit.verification.verified);

  if (unsigned.length > 0) {
    return fail(describeUnsigned(unsigned));
  }

  const main = (await git("merge-base", base, head)).trim();
  const paths = await listChanged(main, head);
  const change = { pull: pull.number, body: pull.body, main, head, own, paths };

  const problems = [await checkTime(change), await checkGuarded(change)].filter(
    (problem) => problem !== undefined,
  );

  return problems.length === 0 ? exit.ok : fail(problems.join("\n\n"));
}

await runMain(async () => {
  try {
    return await review();
  } catch (error) {
    await explain(`could not run: ${error instanceof Error ? error.message : "unknown error"}`);
    throw error;
  }
});
