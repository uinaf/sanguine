import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join, relative } from "node:path";

import { type InferOutput, literal, object, parse, string } from "valibot";

import { digest, readBuilt, readInputs } from "../../tools/built.ts";
import { thisCheckout } from "../../tools/checkout.ts";
import { sha256 } from "./digest.ts";

export const BuildSchema = object({
  schema: literal("sanguine-tape-build/1"),
  commit: string(),
  coreDigest: string(),
  coreInputs: string(),
  modelDigest: string(),
  sourceDigest: string(),
  blood: string(),
  workerd: string(),
  clang: string(),
  artifacts: object({
    native: string(),
    workerd: string(),
    browserWorker: string(),
  }),
});

export type BuildEvidence = InferOutput<typeof BuildSchema>;

export type SourceIdentity = {
  readonly coreBytes: Buffer;
  readonly coreDigest: string;
  readonly coreInputs: string;
  readonly modelDigest: string;
  readonly sourceDigest: string;
};

const filesUnder = async (
  root: string,
  folder: string,
  keep: (name: string) => boolean,
): Promise<Array<string>> => {
  const found: Array<string> = [];

  const visit = async (absolute: string): Promise<void> => {
    let entries;

    try {
      entries = await readdir(absolute, { withFileTypes: true });
    } catch (error) {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") {
        return;
      }

      throw error;
    }

    for (const entry of entries) {
      const path = join(absolute, entry.name);

      if (entry.isDirectory()) {
        await visit(path);
      } else if (entry.isFile() && keep(entry.name)) {
        found.push(relative(root, path).replaceAll("\\", "/"));
      }
    }
  };

  await visit(join(root, folder));

  return found.sort();
};

const filesDigest = async (root: string, files: ReadonlyArray<string>): Promise<string> => {
  const hash = createHash("sha256");

  for (const file of files) {
    hash.update(`${file}\0`);
    hash.update(await readFile(join(root, file)));
    hash.update("\0");
  }

  return hash.digest("hex");
};

export async function sourceIdentity(): Promise<SourceIdentity> {
  const { root } = thisCheckout();
  const coreBytes = await readBuilt("core");
  const coreDigest = digest(coreBytes);
  const coreInputs = (await readInputs("core")).hash;

  const modelFiles = [
    "model/SPEC.md",
    ...(await filesUnder(root, "model/src", (name) => name.endsWith(".ts"))),
  ];

  const tapeFiles = [
    ...(await filesUnder(
      root,
      "lab/tape",
      (name) => name.endsWith(".ts") || name.endsWith(".json"),
    )),
    ...(await filesUnder(root, "blood/tape", (name) => name.endsWith(".blood"))),
    ...(await filesUnder(root, "packages/core/src", (name) => name.endsWith(".ts"))),
    ...(await filesUnder(root, "packages/core/gen", (name) => name.endsWith(".ts"))),
    "packages/core/package.json",
    "proto/package.json",
    "pnpm-lock.yaml",
    "tools/toolchain.ts",
    ...(await filesUnder(root, "proto/gen", (name) => name.endsWith(".ts"))),
    ...(await filesUnder(root, "proto/ts", (name) => name.endsWith(".ts"))),
  ];

  const modelDigest = await filesDigest(root, modelFiles);
  const toolDigest = await filesDigest(root, tapeFiles);
  const sourceDigest = sha256(JSON.stringify({ coreInputs, modelDigest, toolDigest }));

  return { coreBytes, coreDigest, coreInputs, modelDigest, sourceDigest };
}

export const buildDigest = (build: BuildEvidence): string =>
  sha256(
    JSON.stringify({
      schema: build.schema,
      commit: build.commit,
      coreDigest: build.coreDigest,
      coreInputs: build.coreInputs,
      modelDigest: build.modelDigest,
      sourceDigest: build.sourceDigest,
      blood: build.blood,
      workerd: build.workerd,
      clang: build.clang,
      artifacts: build.artifacts,
    }),
  );

export const artifactDigestForHost = (
  host: string,
  build: BuildEvidence,
  coreDigest: string,
): string => {
  if (host === "native") {
    return build.artifacts.native;
  }

  if (host === "workerd") {
    return build.artifacts.workerd;
  }

  if (host === "node") {
    return coreDigest;
  }

  return build.artifacts.browserWorker;
};

export async function verifyBuild(
  folder: string,
  commit: string,
): Promise<{ readonly build: BuildEvidence; readonly identity: SourceIdentity }> {
  let build: BuildEvidence;

  try {
    build = parse(BuildSchema, JSON.parse(await readFile(join(folder, "build.json"), "utf8")));
  } catch (error) {
    throw new Error(
      `the build folder ${folder} has no readable build.json: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }

  const identity = await sourceIdentity();
  const errors: Array<string> = [];

  if (build.commit !== commit) {
    errors.push(`build names commit ${build.commit}, not ${commit}`);
  }

  if (build.coreDigest !== identity.coreDigest) {
    errors.push(
      `stale core.wasm: build has ${build.coreDigest}, checkout has ${identity.coreDigest}`,
    );
  }

  if (build.coreInputs !== identity.coreInputs) {
    errors.push(
      `stale core source: build has ${build.coreInputs}, checkout has ${identity.coreInputs}`,
    );
  }

  if (build.modelDigest !== identity.modelDigest) {
    errors.push(
      `stale model source: build has ${build.modelDigest}, checkout has ${identity.modelDigest}`,
    );
  }

  if (build.sourceDigest !== identity.sourceDigest) {
    errors.push(
      `stale tape or package source: build has ${build.sourceDigest}, checkout has ${identity.sourceDigest}`,
    );
  }

  for (const [name, file] of [
    ["native", "native"],
    ["workerd", "workerd.js"],
    ["browserWorker", "browser-worker.js"],
  ] as const) {
    let artifact: Uint8Array;

    try {
      artifact = await readFile(join(folder, file));
    } catch {
      errors.push(`stale ${name} artifact: ${file} is missing`);
      continue;
    }

    const actual = digest(artifact);

    if (actual !== build.artifacts[name]) {
      errors.push(
        `stale ${name} artifact: ${file} is ${actual}, build says ${build.artifacts[name]}`,
      );
    }
  }

  if (errors.length > 0) {
    throw new Error(`the build is stale or does not match: ${errors.join("; ")}`);
  }

  return { build, identity };
}
