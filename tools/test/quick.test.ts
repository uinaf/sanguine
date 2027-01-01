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

test("a pull request runs the quick and lost-edits checks, gated by verify", async () => {
  const workflow = await readWorkflow("ci");
  const all = jobs(workflow);
  const checks = all.get("checks") ?? "";

  expect(triggers(workflow)).toEqual(["pull_request"]);
  expect([...all.keys()]).toEqual(["checks", "verify"]);
  expect(checks).toMatch(/^ {6}fail-fast: false$/mu);
  expect(checks).toMatch(/^ {8}suite: \[quick, lost-edits\]$/mu);
  expect(checks).toMatch(/^ {8}run: pnpm run "verify:\$\{\{ matrix\.suite \}\}"$/mu);
  expect(checks).toMatch(/^ {10}name: evidence-\$\{\{ matrix\.suite \}\}$/mu);
  expect(all.get("verify")).toMatch(/^ {4}needs: checks$/mu);
  expect(all.get("verify")).toMatch(/^ {4}if: always\(\)$/mu);
  expect(all.get("verify")).toMatch(/^ {10}RESULT: \$\{\{ needs\.checks\.result \}\}$/mu);
  expect(all.get("verify")).toMatch(/^ {8}run: test "\$RESULT" = "success"$/mu);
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
