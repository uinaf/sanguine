import { execFile } from "node:child_process";
import { promisify } from "node:util";

import {
  type GenericSchema,
  type InferOutput,
  literal,
  nullable,
  number,
  object,
  parse,
  pipe,
  regex,
  safeParse,
  string,
} from "valibot";

import { thisCheckout } from "./checkout.ts";
import { CouldNotRun, exit, runMain } from "./exit.ts";
import {
  findProblem,
  isGuarded,
  type Link,
  readCommits,
  readLinks,
  type Review,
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

const Post = object({
  body: string(),
  user: object({ login: string() }),
  author_association: string(),
  html_url: string(),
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

async function readReview(pull: number, { kind, id }: Link): Promise<Review | undefined> {
  const answer = await ask(
    kind === "comment" ? `issues/comments/${id}` : `pulls/${pull}/reviews/${id}`,
    Post,
  );

  if (answer === undefined) {
    return undefined;
  }

  const { body, user, author_association: association, html_url: url } = answer;

  return url.toLowerCase().includes(`/pull/${pull}#`)
    ? { login: user.login, association, text: body }
    : undefined;
}

async function checkLink(
  link: Link,
  { number: pull, body }: { number: number; body: string },
  base: string,
  head: string,
): Promise<string | undefined> {
  const review = await readReview(pull, link);

  if (review === undefined) {
    return "this pull request has no such comment";
  }

  const found = findProblem(review, body);

  if ("problem" in found) {
    return found.problem;
  }

  const own = (await git("rev-list", `${base}..${head}`)).split("\n");
  const commit = readCommits(review.text).find((each) => own.includes(each));

  if (commit === undefined) {
    return "it does not name the full id of a commit of this pull request";
  }

  const unreviewed = await listUnreviewed(base, commit, head);

  if (unreviewed.length > 0) {
    return `it read ${commit}, and guarded files changed after that. Ask for a new review of ${JSON.stringify(unreviewed)}`;
  }

  console.log(`Reviewed by ${review.login} with ${found.model} at ${commit}: ${link.url}`);

  return undefined;
}

await runMain(async () => {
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
  const base = `refs/remotes/origin/${pull.base.ref}`;
  const paths = await listGuarded(base, head);

  if (paths.length === 0) {
    console.log("No guarded file changed, so this needs no review from another model family");

    return exit.ok;
  }

  const links = readLinks(pull.body, repository, pull.number);

  for (const link of links) {
    const problem = await checkLink(link, pull, base, head);

    if (problem === undefined) {
      return exit.ok;
    }

    console.error(`${link.url} does not count: ${problem}`);
  }

  console.error(
    `${paths.length} guarded files changed, and they need a review from an agent of another model family:`,
  );

  for (const path of paths) {
    console.error(`  ${JSON.stringify(path)}`);
  }

  console.error(
    `Put this line in the text of the pull request: Review: https://github.com/${repository}/pull/${pull.number}#issuecomment-NUMBER`,
  );

  return exit.failed;
});
