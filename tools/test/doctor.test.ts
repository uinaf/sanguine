import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { afterEach, beforeEach, expect, test } from "vite-plus/test";

import { compareNode } from "../prerequisites.ts";
import { bloodSource, sourceFolder } from "../blood-source.ts";
import { installedTool, toolFolder, tools } from "../toolchain.ts";
import { copyTools } from "./copy.ts";

const run = promisify(execFile);
let root = "";

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "sanguine-doctor-"));
  await copyTools(root);
  await writeFile(join(root, "tools/browser-probe.ts"), 'console.log("stand-in");');
  await mkdir(join(root, "node_modules"));
  await writeFile(join(root, "node_modules/.modules.yaml"), "");

  for (const tool of Object.values(tools)) {
    for (const { path, reports } of tool.programs) {
      const file = join(toolFolder(root, tool), path);

      await mkdir(join(file, ".."), { recursive: true });
      await writeFile(file, `#!/bin/sh\necho "${reports} stand-in"\n`);
      await chmod(file, 0o755);
    }
  }

  for (const folder of Object.keys(bloodSource.folders)) {
    await mkdir(join(sourceFolder(root), folder), { recursive: true });
  }
});

afterEach(() => rm(root, { recursive: true, force: true }));

async function doctor(): Promise<{ code: number; output: string }> {
  try {
    const { stdout } = await run(process.execPath, [join(root, "tools/doctor.ts")]);

    return { code: 0, output: stdout };
  } catch (error) {
    if (error instanceof Error && "code" in error && "stderr" in error) {
      return { code: Number(error.code), output: String(error.stderr) };
    }

    throw error;
  }
}

test("passes when every tool is right", async () => {
  expect(await doctor()).toMatchObject({ code: 0 });
});

test("names a missing tool and how to get it", async () => {
  await rm(toolFolder(root, tools.blood), { recursive: true });
  expect(await doctor()).toEqual({
    code: 1,
    output: `WRONG  blood: missing, need blood ${tools.blood.version}. Run: pnpm run setup\n`,
  });
});

test("a test that needs a missing tool says the same as the doctor", async () => {
  await rm(join(toolFolder(root, tools.postgres), "bin/initdb"));

  const { output } = await doctor();

  expect(output).toBe(
    `WRONG  initdb: missing, need postgresql ${tools.postgres.version}. Run: pnpm run setup\n`,
  );
  expect(() => installedTool(root, tools.postgres)).toThrow(output.slice("WRONG  ".length).trim());
  expect(installedTool(root, tools.bun)).toBe(toolFolder(root, tools.bun));
});

test.each(["", "std"])("names the missing source of Blood: %j", async (folder) => {
  await rm(join(sourceFolder(root), folder), { recursive: true });
  expect(await doctor()).toEqual({
    code: 1,
    output: `WRONG  source of blood: missing, need ${tools.blood.version}. Run: pnpm run setup\n`,
  });
});

test("names a tool with the wrong version", async () => {
  await writeFile(
    join(toolFolder(root, tools.blood), "blood"),
    "#!/bin/sh\necho blood of another version\n",
  );

  const { code, output } = await doctor();

  expect(code).toBe(1);
  expect(output).toContain(
    `answered "blood of another version", need "blood ${tools.blood.version}"`,
  );
});

test("has its own exit code when it could not run", async () => {
  await rm(join(root, ".node-version"));
  expect((await doctor()).code).toBe(2);
});

test.each(["v98.9.9", "v99.1.1", "v100.0.0"])("refuses Node %s for 99.1.2", (version) => {
  expect(compareNode(version, "99.1.2\n").tag).toBe("wrong");
});

test.each(["v99.1.2", "v99.2.0"])("accepts Node %s for 99.1.2", (version) => {
  expect(compareNode(version, "99.1.2\n").tag).toBe("right");
});
