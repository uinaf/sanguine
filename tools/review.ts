import { execFile } from "node:child_process";
import { appendFile } from "node:fs/promises";
import { promisify } from "node:util";

import {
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
  type Entry,
  isGuarded,
  isInsider,
  type Link,
  type Post,
  readLinks,
  readReview,
} from "./review-policy.ts";

const run = promisify(execFile);
const requestLimitMs = 30_000;

const Commit = pipe(string(), regex(/^[0-9a-f]{40}$/u));

const Pull = object({
  number: number(),
  body: nullable(string(), ""),
  base: object({ ref: string() }),
  head: object({ sha: Commit }),
});

const Conflict = object({ code: literal(1), stdout: string() });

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

async function listGuarded(base: string, commit: string): Promise<Array<string>> {
  const changed = await git("diff", "--name-only", "--no-renames", "-z", `${base}...${commit}`);

  return changed.split("\0").filter((path) => path !== "" && isGuarded(path));
}

async function mergeAgain(commit: string, main: string): Promise<Array<string>> {
  const args = ["merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", commit, main];

  try {
    return (await git(...args)).split("\0");
  } catch (error) {
    const conflict = safeParse(Conflict, error instanceof Error ? error.cause : undefined);

    if (conflict.success) {
      return conflict.output.stdout.split("\0");
    }

    throw error;
  }
}

async function listUnreviewed(base: string, commit: string, head: string): Promise<Array<string>> {
  const main = (await git("merge-base", base, head)).trim();
  const [tree = "", ...conflicts] = await mergeAgain(commit, main);
  const changed = await git("diff", "--name-only", "--no-renames", "-z", tree, head);

  return [...new Set([...conflicts, ...changed.split("\0")])].filter((path) => isGuarded(path));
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

async function isSettled(pull: number, link: Link | undefined, since: string): Promise<boolean> {
  const answer = link === undefined ? undefined : await readPost(pull, link);

  return answer !== undefined && isInsider(answer) && answer.date > since;
}

type Verdict = "counts" | "does not count" | "stops";

async function checkReview(
  { review: link, settled }: Entry,
  post: Post | undefined,
  { number: pull, body }: { number: number; body: string },
  base: string,
  head: string,
): Promise<{ verdict: Verdict; why: string }> {
  if (post === undefined) {
    return { verdict: "does not count", why: "this pull request has no such comment" };
  }

  const review = readReview(post, body);

  if ("problem" in review) {
    return { verdict: "does not count", why: review.problem };
  }

  const { model, commit, isReady } = review;
  const own = (await git("rev-list", `${base}..${head}`)).split("\n");

  if (!own.includes(commit)) {
    return {
      verdict: "does not count",
      why: `it read ${commit}, and that is no commit of this pull request. After a rebase, ask for a new review`,
    };
  }

  if (!isReady && !(await isSettled(pull, settled, post.date))) {
    return {
      verdict: "stops",
      why: 'it says "changes needed". Link a newer review that says ready, or put "Settled: LINK" under its line, with a newer comment that answers the findings',
    };
  }

  const unreviewed = await listUnreviewed(base, commit, head);

  return unreviewed.length > 0
    ? {
        verdict: "does not count",
        why: `it read ${commit}, and guarded files changed after that. Ask for a new review of ${JSON.stringify(unreviewed)}`,
      }
    : {
        verdict: "counts",
        why: `Reviewed by ${post.login} with ${model} at ${commit}: ${link.url}`,
      };
}

async function explain(text: string): Promise<void> {
  const summary = process.env["GITHUB_STEP_SUMMARY"];

  if (summary !== undefined) {
    await appendFile(summary, `~~~~text\n${text}\n~~~~\n`);
  }
}

function describeNeed(
  paths: Array<string>,
  problems: Array<string>,
  url: string,
  head: string,
): string {
  return [
    ...problems,
    `${paths.length} guarded files changed, and they need a review from an agent of another model family:`,
    ...paths.map((path) => `  ${JSON.stringify(path)}`),
    "",
    "The comment of the reviewer has these lines, and the signature is its last line:",
    "",
    `  Reviewed: ${head}`,
    "  Verdict: ready",
    "",
    "  <sub>Written by an AI agent (OpenCode, gpt-6.3-astra-medium)</sub>",
    "",
    "The text of the pull request has a line with the link, and ends with the signature of its author:",
    "",
    `  Review: ${url}#issuecomment-NUMBER`,
    "",
    "  <sub>Written by an AI agent (OpenCode, claude-opus-5-6)</sub>",
  ].join("\n");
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

  const base = `refs/remotes/origin/${pull.base.ref}`;
  const paths = await listGuarded(base, head);

  if (paths.length === 0) {
    console.log("No guarded file changed, so this needs no review from another model family");

    return exit.ok;
  }

  const posts = await Promise.all(
    readLinks(pull.body, repository, pull.number).map(async (entry) => ({
      entry,
      post: await readPost(pull.number, entry.review),
    })),
  );

  const problems: Array<string> = [];

  for (const { entry, post } of posts.toSorted((left, right) =>
    (right.post?.date ?? "").localeCompare(left.post?.date ?? ""),
  )) {
    const { verdict, why } = await checkReview(entry, post, pull, base, head);

    if (verdict === "counts") {
      console.log(why);

      return exit.ok;
    }

    problems.push(`${entry.review.url} does not count: ${why}`);

    if (verdict === "stops") {
      break;
    }
  }

  const need = describeNeed(
    paths,
    problems,
    `https://github.com/${repository}/pull/${pull.number}`,
    head,
  );

  console.error(need);
  await explain(need);

  return exit.failed;
}

await runMain(async () => {
  try {
    return await review();
  } catch (error) {
    await explain(`could not run: ${error instanceof Error ? error.message : "unknown error"}`);
    throw error;
  }
});
