import { spawn, spawnSync } from "node:child_process";
import { cp, mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import { array, object, parse, string } from "valibot";
import { build } from "vite";

import { digest } from "../../tools/built.ts";
import { findProgram } from "../../tools/blood.ts";
import { thisCheckout } from "../../tools/checkout.ts";
import { CouldNotRun } from "../../tools/exit.ts";
import { tools } from "../../tools/toolchain.ts";
import { sourceIdentity } from "./identity.ts";
import type { BuildEvidence } from "./identity.ts";

const usage = "use: node lab/tape/build.ts --out <folder> --commit <sha>";

const Built = array(object({ output: array(object({ code: string() })) }));

const { values } = parseArgs({
  options: {
    out: { type: "string" },
    commit: { type: "string", default: "unknown" },
  },
});

if (values.out === undefined) {
  throw new CouldNotRun(usage);
}

const { root } = thisCheckout();
const out = resolve(values.out);
const identity = await sourceIdentity();

await mkdir(out, { recursive: true });

const clang = (): string => {
  const wanted = process.env["SANGUINE_NATIVE_CC"];

  if (wanted !== undefined) {
    return wanted;
  }

  for (const name of ["clang-19", "clang-16", "clang"]) {
    const found = spawnSync(name, ["--version"], { stdio: "ignore" });

    if (found.status === 0) {
      return name;
    }
  }

  throw new CouldNotRun("a native Blood build needs Clang 16 or newer; set SANGUINE_NATIVE_CC");
};

const cc = clang();
const ccVersion = spawnSync(cc, ["--version"], { encoding: "utf8" });

const clangVersion =
  (ccVersion.stdout ?? "").trim().split("\n")[0]?.trim() ?? ccVersion.error?.message ?? cc;

const nativeFolder = await mkdtemp(join(tmpdir(), "sanguine-tape-native-"));
const cacheFolder = await mkdtemp(join(tmpdir(), "sanguine-tape-cache-"));

try {
  for (const name of ["core", "schema", "tape"] as const) {
    const target = join(nativeFolder, name);

    await mkdir(target);
    const source = join(root, "blood", name);

    for (const file of await readdir(source)) {
      if (file.endsWith(".blood")) {
        await cp(join(source, file), join(target, file));
      }
    }
  }

  await writeFile(
    join(nativeFolder, "workspace.blood"),
    'Workspace { members: ["core", "schema", "tape"] }\n',
  );

  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("BLOOD_")),
  );

  const native = join(out, "native");

  const ended = await new Promise<number | null>((done, failed) => {
    const child = spawn(
      findProgram(root, tools.blood, "blood"),
      ["build", "tape.main", "--release", "--opt=2", "-o", native],
      {
        cwd: nativeFolder,
        env: {
          ...env,
          BLOOD_CC: cc,
          BLOOD_DB: join(cacheFolder, "store"),
          BLOOD_OBJ_CACHE: join(cacheFolder, "objects"),
          BLOOD_QUERY_V2_COLD: "1",
        },
        stdio: "inherit",
      },
    );

    child.on("error", failed);
    child.on("exit", (code) => done(code));
  });

  if (ended !== 0) {
    throw new CouldNotRun(`the native tape player did not build (exit ${String(ended)})`);
  }
} finally {
  await Promise.all([
    rm(nativeFolder, { recursive: true, force: true }),
    rm(cacheFolder, { recursive: true, force: true }),
  ]);
}

async function bundle(entry: string, outFile: string, externalWasm: boolean): Promise<void> {
  const built = await build({
    configFile: false,
    logLevel: "warn",
    root: import.meta.dirname,
    ssr: { noExternal: true, target: "webworker" },
    build: {
      write: false,
      minify: false,
      ssr: entry,
      ...(externalWasm
        ? {
            rolldownOptions: {
              external: [/\.wasm$/u],
              output: { paths: (id: string) => (id.endsWith(".wasm") ? "./core.wasm" : id) },
            },
          }
        : null),
    },
  });

  const code = parse(Built, [built].flat())[0]?.output[0]?.code;

  if (code === undefined) {
    throw new CouldNotRun(`the bundle of ${entry} is empty`);
  }

  await writeFile(outFile, code);
}

await bundle(join(import.meta.dirname, "workerd.ts"), join(out, "workerd.js"), true);

await bundle(join(import.meta.dirname, "browser-worker.ts"), join(out, "browser-worker.js"), false);

const evidence: BuildEvidence = {
  schema: "sanguine-tape-build/1",
  commit: values.commit,
  coreDigest: identity.coreDigest,
  coreInputs: identity.coreInputs,
  modelDigest: identity.modelDigest,
  sourceDigest: identity.sourceDigest,
  blood: tools.blood.version,
  workerd: tools.workerd.version,
  clang: clangVersion,
  artifacts: {
    native: digest(await readFile(join(out, "native"))),
    workerd: digest(await readFile(join(out, "workerd.js"))),
    browserWorker: digest(await readFile(join(out, "browser-worker.js"))),
  },
};

await writeFile(join(out, "build.json"), `${JSON.stringify(evidence, null, 2)}\n`);

console.log(
  JSON.stringify({
    out,
    coreDigest: identity.coreDigest,
    sourceDigest: identity.sourceDigest,
    modelDigest: identity.modelDigest,
    blood: tools.blood.version,
    workerd: tools.workerd.version,
    files: ["native", "workerd.js", "browser-worker.js", "build.json"],
  }),
);
