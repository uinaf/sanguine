import { spawnSync } from "node:child_process";
import {
  access,
  chmod,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, expect, test } from "vite-plus/test";

import { bloodSource, sourceFolder } from "../blood-source.ts";
import { toolFolder, tools } from "../toolchain.ts";

const source = join(import.meta.dirname, "../..");
const pinned = "161.0.8219.4";
let root = "";

const standIn = `
import { readFileSync } from "node:fs";
const type = {
  launch: async () => {
    const state = readFileSync(new URL("./state", import.meta.url), "utf8");
    if (state.startsWith("error")) throw new Error(state);
    return { version: () => state, close: async () => {} };
  },
};
export const [chromium, firefox, webkit] = [type, type, type];
`;

const cli = `
const { appendFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const args = process.argv.slice(2);
appendFileSync(join(__dirname, "calls"), args.join(" ") + "\\n");
if (process.env.STAND_IN_FAILS) {
  console.log("no space left on the disk");
  process.exit(1);
}
if (args.includes("--force")) {
  writeFileSync(join(__dirname, "state"), process.env.STAND_IN_INSTALLS ?? "${pinned}");
}
`;

async function setBrowser(state: string): Promise<void> {
  await writeFile(join(root, "node_modules/playwright/state"), state);
}

function start(script: string, env: Record<string, string> = {}, ...args: Array<string>) {
  const program = join(root, "tools", script);

  const { status, stdout, stderr } = spawnSync(process.execPath, [program, ...args], {
    encoding: "utf8",
    env: {
      ...process.env,
      SANGUINE_BROWSER: "chromium",
      HOME: join(root, "home"),
      XDG_CACHE_HOME: join(root, "cache"),
      ...env,
    },
  });

  return { code: status, output: stdout + stderr };
}

async function installs(): Promise<string> {
  return readFile(join(root, "node_modules/playwright/calls"), "utf8").catch(() => "");
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "sanguine-browser-"));
  await Promise.all(
    ["tools", "package.json", ".node-version"].map((path) =>
      cp(join(source, path), join(root, path), { recursive: true }),
    ),
  );

  const playwright = join(root, "node_modules/playwright");
  const core = join(root, "node_modules/playwright-core");

  await mkdir(playwright, { recursive: true });
  await mkdir(core);
  await symlink(join(source, "node_modules/valibot"), join(root, "node_modules/valibot"));
  await writeFile(join(root, "node_modules/.modules.yaml"), "");
  await writeFile(join(playwright, "package.json"), '{ "exports": "./index.mjs" }');
  await writeFile(join(playwright, "index.mjs"), standIn);
  await writeFile(join(playwright, "cli.js"), cli);
  await writeFile(join(core, "package.json"), "{}");
  await writeFile(
    join(core, "browsers.json"),
    JSON.stringify({
      browsers: [
        { name: "chromium", browserVersion: "1.0" },
        { name: "chromium-headless-shell", browserVersion: pinned },
        { name: "firefox", browserVersion: pinned },
      ],
    }),
  );

  for (const folder of Object.keys(bloodSource.folders)) {
    await mkdir(join(sourceFolder(root), folder), { recursive: true });
  }

  for (const tool of Object.values(tools)) {
    for (const { path, reports } of tool.programs) {
      const file = join(toolFolder(root, tool), path);

      await mkdir(join(file, ".."), { recursive: true });
      await writeFile(file, `#!/bin/sh\necho "${reports} stand-in"\n`);
      await chmod(file, 0o755);
    }
  }
});

afterEach(() => rm(root, { recursive: true, force: true }));

test("the pinned browser is right and is not installed again", async () => {
  await setBrowser(pinned);
  expect(start("doctor.ts")).toMatchObject({
    code: 0,
    output: expect.stringContaining(`ok     chromium: ${pinned}`),
  });
  expect(start("setup.ts").code).toBe(0);
  expect(await installs()).toBe("");
});

test.each([
  ["another version", "148.0.7778.96", `it is version 148.0.7778.96, need ${pinned}`],
  ["a missing file", "error: Executable doesn't exist at /x", "it does not start"],
  ["a file without the right to run", "error: spawn /x EACCES", "it does not start"],
])("doctor refuses %s, and the setup that it names repairs it", async (_, state, problem) => {
  await setBrowser(state);
  expect(start("doctor.ts")).toMatchObject({
    code: 1,
    output: expect.stringContaining(`WRONG  chromium: ${problem}. Run: pnpm run setup\n`),
  });
  expect(start("setup.ts").code).toBe(0);
  expect(await installs()).toBe("install --force --only-shell chromium\n");
  expect(start("doctor.ts").code).toBe(0);
});

test("a test whose browser is missing says the same as the doctor", async () => {
  await setBrowser("error: Executable doesn't exist at /x. Run: npx playwright install");
  await writeFile(
    join(root, "tools/one-test.ts"),
    'import { launchBrowser } from "./launch.ts"; await launchBrowser().catch((error) => console.log(error.message));',
  );
  expect(start("one-test.ts").output).toBe("chromium: it does not start. Run: pnpm run setup\n");
});

test("what builds the core installs no browser and none of the tools for tests", async () => {
  await setBrowser("error: Executable doesn't exist at /x");
  await rm(toolFolder(root, tools.postgres), { recursive: true });

  const old = `${toolFolder(root, tools.blood)}-old`;

  await mkdir(old);
  const unused = join(root, "cache/sanguine/unused.tar.gz");
  const ofAnother = join(root, "home/.cache/sanguine/unused.tar.gz");

  for (const file of [unused, ofAnother]) {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, "");
    await utimes(file, 0, 0);
  }

  expect(start("setup.ts", {}, "--build")).toEqual({ code: 0, output: "" });
  await expect(access(unused), "setup removes what nobody used").rejects.toThrow("ENOENT");
  expect((await stat(ofAnother)).mtimeMs, "and touches no other folder").toBe(0);
  await expect(access(old), "the old Blood").rejects.toThrow("ENOENT");
  expect(await installs()).toBe("");
  expect(start("setup.ts", {}, "--bild")).toMatchObject({
    code: 2,
    output: expect.stringContaining("--bild is unknown"),
  });
});

test("runtime setup checks the browser without installing the compiler or its sources", async () => {
  await setBrowser("error: Executable doesn't exist at /x");
  await rm(toolFolder(root, tools.blood), { recursive: true });
  await rm(sourceFolder(root), { recursive: true });

  expect(start("setup.ts", { STAND_IN_INSTALLS: pinned }, "--runtime").code).toBe(0);
  expect(await installs()).toContain("chromium");
  await expect(access(toolFolder(root, tools.blood))).rejects.toThrow("ENOENT");
  await expect(access(sourceFolder(root))).rejects.toThrow("ENOENT");
});

test("another browser is installed only when somebody asks for it", async () => {
  const env = { SANGUINE_BROWSER: "firefox" };

  await setBrowser("148.0");
  expect(start("doctor.ts", env)).toMatchObject({
    code: 1,
    output: expect.stringContaining(`WRONG  firefox: it is version 148.0, need ${pinned}`),
  });
  expect(start("setup.ts", env).code).toBe(0);
  expect(await installs()).toBe("install --force firefox\n");
});

test("a browser that no test knows is refused by name", async () => {
  expect(start("doctor.ts", { SANGUINE_BROWSER: "netscape" })).toMatchObject({
    code: 2,
    output: expect.stringContaining(
      'SANGUINE_BROWSER is "netscape". It can be chromium, firefox, webkit',
    ),
  });
});

test("a missing system package has its own advice and starts no download", async () => {
  await setBrowser("error: x: error while loading shared libraries: libnspr4.so: cannot open");

  const advice =
    "chromium: the system misses a package that it needs (libnspr4.so). Run: pnpm exec playwright install-deps chromium\n";

  expect(start("doctor.ts")).toMatchObject({ code: 1, output: expect.stringContaining(advice) });
  expect(start("setup.ts")).toMatchObject({ code: 1, output: expect.stringContaining(advice) });
  expect(await installs()).toBe("");
});

test("setup fails with both versions when the install does not help", async () => {
  await setBrowser("148.0.7778.96");
  expect(start("setup.ts", { STAND_IN_INSTALLS: "148.0.7778.96" })).toMatchObject({
    code: 1,
    output: expect.stringContaining(`chromium: it is version 148.0.7778.96, need ${pinned}`),
  });
});

test("setup shows why the browser could not be installed", async () => {
  await setBrowser("error: Executable doesn't exist at /x");

  const old = `${toolFolder(root, tools.blood)}-old`;

  await mkdir(old);

  const { code, output } = start("setup.ts", { STAND_IN_FAILS: "1" });

  expect(code).toBe(2);
  expect(output).toContain("no space left on the disk");
  expect(output).toContain("could not install chromium");
  await expect(access(old)).rejects.toThrow("ENOENT");
});
