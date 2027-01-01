import { glob, readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

import { root } from "../built.ts";
import { lostEdits, slow } from "../slow.ts";

const readWorkflow = (name: string): Promise<string> =>
  readFile(join(root, `.github/workflows/${name}.yml`), "utf8");

const triggers = (workflow: string): Array<string> =>
  [...(/^on:\n((?: .*\n)+)/mu.exec(workflow)?.[1] ?? "").matchAll(/^ {2}(\w+):$/gmu)].map(
    ([, name = ""]) => name,
  );

const jobs = (workflow: string): Map<string, string> =>
  new Map(
    (workflow.split("\njobs:\n")[1] ?? "")
      .split(/^(?= {2}\S+:$)/mu)
      .map((job) => [/^ {2}(\S+):/u.exec(job)?.[1] ?? "", job]),
  );

test("a pull request runs quick as verify and lost-edits beside it", async () => {
  const workflow = await readWorkflow("ci");
  const all = jobs(workflow);
  const verify = all.get("verify") ?? "";

  expect(triggers(workflow)).toEqual(["pull_request"]);
  expect([...all.keys()]).toEqual(["verify"]);
  expect(verify).toMatch(/^ {4}name: \$\{\{ matrix\.check \}\}$/mu);
  expect(verify).toMatch(/^ {6}fail-fast: false$/mu);
  expect(verify).toMatch(/^ {10}- check: verify\n {12}suite: quick$/mu);
  expect(verify).toMatch(/^ {10}- check: lost-edits\n {12}suite: lost-edits$/mu);
  expect(verify).toMatch(/^ {8}run: pnpm run "verify:\$\{\{ matrix\.suite \}\}"$/mu);
  expect(verify).toMatch(/^ {10}name: evidence-\$\{\{ matrix\.suite \}\}$/mu);
  expect(verify).not.toMatch(/^ {4}needs:/mu);
});

test("a merge runs the full checks one run at a time", async () => {
  const workflow = await readWorkflow("full");

  expect(workflow).toMatch(/^on:\n {2}push:\n {4}branches: \[main\]$/mu);
  expect(workflow).toMatch(
    /^concurrency:\n {2}group: full-checks-\$\{\{ github\.workflow \}\}-\$\{\{ github\.ref \}\}\n {2}cancel-in-progress: false$/mu,
  );
});

test("the website is deployed by hand, after the full checks", async () => {
  const workflow = await readWorkflow("website");
  const all = jobs(workflow);

  expect(triggers(await readWorkflow("full"))).toEqual([
    "push",
    "workflow_call",
    "workflow_dispatch",
  ]);
  expect(triggers(workflow)).toEqual(["workflow_dispatch"]);
  expect([...all.keys()]).toEqual(["plan", "checks", "preview"]);
  expect(all.get("plan")).toMatch(/if: github\.ref != 'refs\/heads\/main'\n.*\n.*\n +exit 1$/mu);
  expect(all.get("checks")).toMatch(/^ {4}needs: plan$/mu);
  expect(all.get("checks")).toMatch(/^ {4}uses: \$\/\.github\/workflows\/full\.yml$/mu);
  expect(all.get("preview")).toMatch(/^ {4}needs: checks\n {4}environment: production$/mu);
  expect(all.get("preview")).not.toMatch(/^ {4}if:/mu);
});

async function filesOf(pattern: string): Promise<Array<string>> {
  const [, before = pattern, choices = "", after = ""] =
    /^([^{]*)\{([^}]+)\}(.*)$/u.exec(pattern) ?? [];

  const each =
    choices === "" ? [pattern] : choices.split(",").map((choice) => before + choice + after);

  const found: Array<string> = [];

  for (const one of each) {
    for await (const file of glob(one.endsWith("/**") ? `${one}/*.test.ts` : one, {
      cwd: root,
      exclude: ["**/node_modules/**"],
    })) {
      found.push(file);
    }
  }

  return found;
}

test("each slow pattern names test files that exist", async () => {
  for (const { files } of slow) {
    expect(await filesOf(files), files).not.toHaveLength(0);
  }
});

test("every slow file has one place in a pull request", async () => {
  const places = new Map<string, string>();

  for (const { files, place } of slow) {
    expect(["full", "lost-edits"]).toContain(place);

    for (const file of await filesOf(files)) {
      expect(places.get(file), file).toBeUndefined();
      places.set(file, place);
    }
  }

  expect(lostEdits.length).toBeGreaterThan(0);
});
