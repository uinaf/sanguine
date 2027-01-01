import { glob, readFile } from "node:fs/promises";
import { join } from "node:path";

import { expect, test } from "vite-plus/test";

import { root } from "../built.ts";
import { slow } from "../slow.ts";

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

test("a pull request runs the quick checks as verify, and the tests of lost edits beside them", async () => {
  const workflow = await readWorkflow("ci");

  expect(triggers(workflow)).toEqual(["pull_request"]);
  expect([...jobs(workflow).keys()]).toEqual(["verify"]);
  expect(workflow).toMatch(/^ {4}name: \$\{\{ matrix\.check \}\}$/mu);
  expect(workflow).toMatch(/^ {10}- check: verify\n {12}script: verify:quick$/mu);
  expect(workflow).toMatch(/^ {10}- check: lost-edits\n {12}script: verify:lost-edits$/mu);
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

test("each slow pattern names test files that exist", async () => {
  for (const pattern of slow) {
    const [, before = pattern, choices = "", after = ""] =
      /^([^{]*)\{([^}]+)\}(.*)$/u.exec(pattern) ?? [];

    const each = choices.split(",").map((choice) => before + choice + after);

    for (const one of each) {
      const files = glob(one.endsWith("/**") ? `${one}/*.test.ts` : one, {
        cwd: root,
        exclude: ["**/node_modules/**"],
      });

      expect((await files.next()).done, one).toBe(false);
    }
  }
});
