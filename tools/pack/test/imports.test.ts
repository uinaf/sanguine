import { glob, readFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";

import { expect, test } from "vite-plus/test";

import { root } from "../../built.ts";
import { ownImportsIn } from "../src/imports.ts";

const forApps = new Set(
  [
    ...["core/define", "client/agent", "client/browser", "client/canvas", "react"],
    ...["effect", "effect/browser", "effect/server", "effect/cloudflare"],
    ...["server", "cloudflare", "journal/postgres", "journal/storage"],
  ].map((entry) => `@sanguine.build/${entry}`),
);

const apps: Array<string> = [];

for await (const file of glob("examples/*/package.json", { cwd: root })) {
  apps.push(dirname(file));
}

const problemsIn = (app: string, file: string, source: string): Array<string> =>
  ownImportsIn(file, source).flatMap((from) => {
    if (from === null) {
      return [`${file} imports something that nobody can read before it runs`];
    }

    if (from.startsWith("@sanguine.build")) {
      return forApps.has(from) ? [] : [`${file} imports ${from}, which is not for apps`];
    }

    const isInside = !relative(app, join(dirname(file), from)).startsWith("..");

    return isInside ? [] : [`${file} imports ${from}, which a copy of ${app} does not have`];
  });

test("the demo and the starter are among the apps", () => {
  expect(apps).toEqual(expect.arrayContaining(["examples/main-demo", "examples/starter"]));
});

test.each(apps)("%s imports only what an app of somebody else can", async (app) => {
  const problems: Array<string> = [];
  let files = 0;

  for await (const file of glob(`${app}/**/*.{ts,tsx}`, {
    cwd: root,
    exclude: [`${app}/test/**`, "**/node_modules/**"],
  })) {
    files += 1;
    problems.push(...problemsIn(app, file, await readFile(join(root, file), "utf8")));
  }

  expect(files).toBeGreaterThan(5);
  expect(problems).toEqual([]);
});

test("every way to import from inside of our packages is found", () => {
  const source = `
    import { openOn } from "@sanguine.build/client/inside";
    import type { Tab } from "@sanguine.build/client";
    export { openRoom } from "../../packages/room/src/room.ts";
    import "../../../packages/server/src/start.ts";
    const late = await import("@sanguine.build/server/inside");
    const any = await import(late.name);
    import { Plan } from "../plan.ts";
    import { postgres } from "@sanguine.build/journal/postgres";
    import { join } from "node:path";
  `;

  const file = "examples/starter/page/bad.ts";

  expect(problemsIn("examples/starter", file, source)).toEqual([
    `${file} imports @sanguine.build/client/inside, which is not for apps`,
    `${file} imports @sanguine.build/client, which is not for apps`,
    `${file} imports ../../packages/room/src/room.ts, which a copy of examples/starter does not have`,
    `${file} imports ../../../packages/server/src/start.ts, which a copy of examples/starter does not have`,
    `${file} imports @sanguine.build/server/inside, which is not for apps`,
    `${file} imports something that nobody can read before it runs`,
  ]);
});
