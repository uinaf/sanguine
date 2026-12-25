import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import {
  access,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";

import { afterEach, expect, test } from "vite-plus/test";

import { readBuilt } from "../built.ts";
import { describeCheckout } from "../checkout.ts";
import { askHealth, isRunning, labAddress, readRecord } from "../lab-process.ts";

const source = join(import.meta.dirname, "../..");
const startLimitMs = 30_000;
const folders: Array<string> = [];

type Result = { code: number | null; output: string };

async function makeCheckout(server?: string): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "sanguine-lab-")));

  folders.push(root);
  await Promise.all(
    ["tools", "lab", "package.json", ".node-version"].map((path) =>
      cp(join(source, path), join(root, path), { recursive: true }),
    ),
  );

  await mkdir(join(root, "blood/dist"), { recursive: true });
  await writeFile(join(root, "blood/dist/core.wasm"), await readBuilt("core"));
  await symlink(join(source, "node_modules"), join(root, "node_modules"));

  if (server !== undefined) {
    await writeFile(join(root, "lab/server.ts"), server);
  }

  return root;
}

function start(root: string, script: string): { child: ChildProcess; result: Promise<Result> } {
  const env = { ...process.env };

  delete env["SANGUINE_PORT"];

  const child = spawn(process.execPath, [join(root, "tools", script)], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });

  const result = Promise.all([text(child.stdout), text(child.stderr), once(child, "close")]).then(
    ([out, problems]) => ({ code: child.exitCode, output: out + problems }),
  );

  return { child, result };
}

async function untilReady(root: string, lab: { child: ChildProcess }): Promise<number> {
  const { id, port } = describeCheckout(root, undefined);

  await expect.poll(() => askHealth(port)).toBe(id);
  expect(lab.child.exitCode).toBeNull();

  return port;
}

afterEach(async () => {
  for (const root of folders.splice(0)) {
    await start(root, "teardown.ts").result;
    await rm(root, { recursive: true, force: true });
  }
});

test("two checkouts run side by side, and teardown stops only its own", async () => {
  const [first, second] = [await makeCheckout(), await makeCheckout()];

  expect(describeCheckout(first, undefined).port).not.toBe(
    describeCheckout(second, undefined).port,
  );

  const [firstLab, secondLab] = [start(first, "lab.ts"), start(second, "lab.ts")];
  const firstPort = await untilReady(first, firstLab);
  const secondPort = await untilReady(second, secondLab);

  expect(await (await fetch(labAddress(firstPort))).text()).toContain(
    "<title>Sanguine lab</title>",
  );
  expect((await start(first, "teardown.ts").result).code).toBe(0);
  expect(await firstLab.result).toMatchObject({
    code: 0,
    output: expect.stringContaining("The lab is stopped"),
  });
  expect(await askHealth(firstPort)).toBeUndefined();
  await expect.poll(() => askHealth(secondPort)).toBe(describeCheckout(second, undefined).id);
  await access(join(second, ".sanguine/storage/lab.db"));
});

test("an interrupted lab stops its server and keeps its storage", async () => {
  const root = await makeCheckout();
  const lab = start(root, "lab.ts");
  const port = await untilReady(root, lab);

  lab.child.kill("SIGINT");
  expect((await lab.result).code).toBe(0);
  expect(await askHealth(port)).toBeUndefined();
  expect(await readRecord(describeCheckout(root, undefined))).toBeUndefined();
  await access(join(root, ".sanguine/storage/lab.db"));
});

test("a second lab in the same checkout is refused and the first keeps running", async () => {
  const root = await makeCheckout();
  const lab = start(root, "lab.ts");
  const port = await untilReady(root, lab);
  const second = await start(root, "lab.ts").result;

  expect(second).toMatchObject({ code: 2, output: expect.stringContaining("already runs at") });
  await expect.poll(() => askHealth(port)).toBe(describeCheckout(root, undefined).id);
});

test("the server stops by itself after the lab command was killed", async () => {
  const root = await makeCheckout();
  const lab = start(root, "lab.ts");
  const port = await untilReady(root, lab);
  const { id } = describeCheckout(root, undefined);

  lab.child.kill("SIGKILL");
  await expect
    .poll(async () => ((await askHealth(port)) === id ? "it still answers" : "it is gone"), {
      timeout: 15_000,
    })
    .toBe("it is gone");
});

test("teardown stops a server that kept running after the lab command was killed", async () => {
  const root = await makeCheckout(`
    import { createServer } from "node:http";
    setTimeout(() => process.exit(), 30_000);
    createServer((_, response) => response.end(process.env.SANGUINE_CHECKOUT))
      .listen(Number(process.env.SANGUINE_PORT), "127.0.0.1");
  `);

  const lab = start(root, "lab.ts");
  const port = await untilReady(root, lab);

  await expect.poll(() => readRecord(describeCheckout(root, undefined))).toBeDefined();

  lab.child.kill("SIGKILL");
  await once(lab.child, "exit");
  await expect.poll(() => askHealth(port)).toBe(describeCheckout(root, undefined).id);

  const teardown = await start(root, "teardown.ts").result;

  expect(teardown).toMatchObject({ code: 0, output: expect.stringContaining("is stopped") });
  expect(await askHealth(port)).toBeUndefined();
});

test("the lab stops when the process that started it is killed", async () => {
  const root = await makeCheckout();
  const { id, port } = describeCheckout(root, undefined);

  const parent = spawn(
    process.execPath,
    [
      "-e",
      `require("node:child_process").spawn(process.execPath, ["tools/lab.ts"], { stdio: "ignore" }); setTimeout(() => {}, 30_000);`,
    ],
    { cwd: root, stdio: "ignore", env: { ...process.env, SANGUINE_PORT: String(port) } },
  );

  try {
    await expect.poll(() => askHealth(port)).toBe(id);
  } finally {
    parent.kill("SIGKILL");
  }

  await expect.poll(() => askHealth(port)).toBeUndefined();
  await expect.poll(() => readRecord(describeCheckout(root, undefined))).toBeUndefined();
});

test("a server that crashes leaves no child behind", async () => {
  const root = await makeCheckout(`
    import { spawn } from "node:child_process";
    import { writeFileSync } from "node:fs";
    const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30_000)"], { stdio: "ignore" });
    writeFileSync("child.pid", String(child.pid));
    throw new Error("planted failure");
  `);

  const { code, output } = await start(root, "lab.ts").result;
  const child = Number(await readFile(join(root, "child.pid"), "utf8"));

  expect(code).toBe(1);
  expect(output).toContain("planted failure");
  expect(output).toContain("The lab server did not become ready");
  expect(() => process.kill(child, 0)).toThrow("ESRCH");
});

test("a server that ends at once is reported at once", async () => {
  const root = await makeCheckout("process.exit(3);");
  const began = Date.now();
  const { code, output } = await start(root, "lab.ts").result;

  expect(code).toBe(1);
  expect(output).toContain("did not become ready");
  expect(Date.now() - began).toBeLessThan(startLimitMs);
});

test("a server that ignores the polite signal is stopped by force", async () => {
  const root = await makeCheckout(`
    import { createServer } from "node:http";
    setTimeout(() => process.exit(), 30_000);
    process.on("SIGTERM", () => {});
    createServer((_, response) => response.end(process.env.SANGUINE_CHECKOUT))
      .listen(Number(process.env.SANGUINE_PORT), "127.0.0.1");
  `);

  const lab = start(root, "lab.ts");

  await untilReady(root, lab);

  const record = await readRecord(describeCheckout(root, undefined));

  expect((await start(root, "teardown.ts").result).code).toBe(0);
  expect(record !== undefined && (await isRunning(record))).toBe(false);
});
