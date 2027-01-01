import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { CouldNotRun } from "./exit.ts";
import journal from "../packages/journal/package.json" with { type: "json" };

const platforms = ["darwin-arm64", "linux-x64", "linux-arm64"] as const;

export type Platform = (typeof platforms)[number];

type Archive = { url: string; sha256: string };

export type Tool = {
  name: string;
  version: string;
  license: string;
  archives: Record<Platform, Archive>;
  strip: number;
  members: (platform: Platform) => Array<string>;
  programs: Array<{ path: string; reports: string }>;
};

const workspace = readFileSync(join(import.meta.dirname, "../blood/workspace.blood"), "utf8");

function versionIn(file: string, text: string, pattern: RegExp): string {
  const version = pattern.exec(text)?.[0];

  if (version === undefined) {
    throw new CouldNotRun(`${file} names no version`);
  }

  return version;
}

const bloodVersion = versionIn("blood/workspace.blood", workspace, /(?<=toolchain:\s*")[^"]+/u);

const oldNodeVersion = versionIn(
  "packages/journal/package.json",
  journal.engines.node,
  /\d+\.\d+\.\d+/u,
);

const wasiVersion = "35";
const arbitreVersion = "3.1.0";
const zizmorVersion = "1.33.1";
const newestPostgres = "19.0.0";
const oldestPostgres = "15.20.0";
const bunVersion = "1.4.5";
const workerdPin = "1.20261223.1";

const bloodRelease = `https://github.com/anomalyco/blood/releases/download/v${bloodVersion}/blood-${bloodVersion}`;
const wasiRelease = `https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-${wasiVersion}/wasi-sdk-${wasiVersion}.0`;
const arbitreRelease = `https://github.com/jdx/arbitre/releases/download/v${arbitreVersion}/arbitre_${arbitreVersion}`;
const zizmorRelease = `https://github.com/zizmorcore/zizmor/releases/download/v${zizmorVersion}/zizmor`;
const oldNodeRelease = `https://nodejs.org/dist/v${oldNodeVersion}/node-v${oldNodeVersion}`;

const bunRelease = (platform: string) =>
  `https://registry.npmjs.org/@oven/bun-${platform}/-/bun-${platform}-${bunVersion}.tgz`;

const workerdRelease = (platform: string) =>
  `https://registry.npmjs.org/@cloudflare/workerd-${platform}/-/workerd-${platform}-${workerdPin}.tgz`;

const wasiPlatform: Record<Platform, string> = {
  "darwin-arm64": "arm64-macos",
  "linux-x64": "x86_64-linux",
  "linux-arm64": "arm64-linux",
};

const postgresPlatform: Record<Platform, string> = {
  "darwin-arm64": "aarch64-apple-darwin",
  "linux-x64": "x86_64-unknown-linux-gnu",
  "linux-arm64": "aarch64-unknown-linux-gnu",
};

const postgresFolder = (version: string, platform: Platform): string =>
  `postgresql-${version}-${postgresPlatform[platform]}`;

const postgresArchive = (version: string, platform: Platform): string =>
  `https://github.com/theseus-rs/postgresql-binaries/releases/download/${version}/${postgresFolder(version, platform)}.tar.gz`;

const postgresMembers = (version: string, platform: Platform): Array<string> =>
  ["bin/initdb", "bin/postgres", "lib", "share"].map(
    (member) => `${postgresFolder(version, platform)}/${member}`,
  );

const postgresShort = (version: string) => version.replace(/\.\d+$/u, "");
const workerdReports = workerdPin.replace(/^\d+\.(\d{4})(\d{2})(\d{2})\..*$/u, "workerd $1-$2-$3");

export const tools = {
  blood: {
    name: "blood",
    version: bloodVersion,
    license: "MIT",
    archives: {
      "darwin-arm64": {
        url: `${bloodRelease}-macos-arm64.tar.gz`,
        sha256: "f9d08c66232ecf20ac9b57653e9556fd1f21e956e72cae2ba7cf829e303e7e86",
      },
      "linux-x64": {
        url: `${bloodRelease}-linux-x86_64.tar.gz`,
        sha256: "9b79537d6096747979ea1d63d92a14aacd4a041ab8e1b4c6e8e74329ab421083",
      },
      "linux-arm64": {
        url: `${bloodRelease}-linux-arm64.tar.gz`,
        sha256: "7d89c373b932ae318c022644e7101fa9a2cd792ff293e76012c19abcc5b51025",
      },
    },
    strip: 0,
    members: () => [],
    programs: [{ path: "blood", reports: `blood ${bloodVersion} ` }],
  },
  wasi: {
    name: "wasi-sdk",
    version: wasiVersion,
    license: "Apache-2.0 WITH LLVM-exception",
    archives: {
      "darwin-arm64": {
        url: `${wasiRelease}-arm64-macos.tar.gz`,
        sha256: "257b6c4cf1fa06006418c59e7c53a5ccf7d7020a8f18698ddef5550c17db3109",
      },
      "linux-x64": {
        url: `${wasiRelease}-x86_64-linux.tar.gz`,
        sha256: "92848e3c1e3ba924d88489232ab916af7e7ff143ae9dd5f0e437ee0ba4e88d72",
      },
      "linux-arm64": {
        url: `${wasiRelease}-arm64-linux.tar.gz`,
        sha256: "9f80f1cf1a9fcbcd205a9ac1f0a73b3e979b1f21a91838969429a4fd6401c76d",
      },
    },
    strip: 1,
    members: (platform) =>
      ["bin", "lib"].map(
        (folder) => `wasi-sdk-${wasiVersion}.0-${wasiPlatform[platform]}/${folder}`,
      ),
    programs: [
      { path: "bin/clang", reports: "clang version 23.1.6-wasi-sdk " },
      { path: "bin/wasm-ld", reports: "LLD 23.1.6 " },
    ],
  },
  arbitre: {
    name: "arbitre",
    version: arbitreVersion,
    license: "MIT",
    archives: {
      "darwin-arm64": {
        url: `${arbitreRelease}_darwin_arm64.tar.gz`,
        sha256: "930459d98e3006c5d1db3758971975f080d2e49600415a48c856d95f023f52e4",
      },
      "linux-x64": {
        url: `${arbitreRelease}_linux_amd64.tar.gz`,
        sha256: "158fc62366da34cf3461e2b606ca64026c62bbc1c85b2e4b97d31a64ed9a13e9",
      },
      "linux-arm64": {
        url: `${arbitreRelease}_linux_arm64.tar.gz`,
        sha256: "e0adaa491c40591e6220c27c305124bcf9dde8d0c8dfd9264965a92e7b893156",
      },
    },
    strip: 0,
    members: () => [],
    programs: [{ path: "arbitre", reports: arbitreVersion }],
  },
  zizmor: {
    name: "zizmor",
    version: zizmorVersion,
    license: "MIT",
    archives: {
      "darwin-arm64": {
        url: `${zizmorRelease}-aarch64-apple-darwin.tar.gz`,
        sha256: "68516d45723aac36e9c87c47d56e8418009fcb919c6ceb44514d85b9d0c1c011",
      },
      "linux-x64": {
        url: `${zizmorRelease}-x86_64-unknown-linux-gnu.tar.gz`,
        sha256: "3e6a301c7a820a2501915f5a9de8c0486da82bdec7965f068477538a98743d43",
      },
      "linux-arm64": {
        url: `${zizmorRelease}-aarch64-unknown-linux-gnu.tar.gz`,
        sha256: "aa487c792a7cbbe86e4f8dccd3b66de33b3b51813c090aaa0842d7ea08a3fc35",
      },
    },
    strip: 0,
    members: () => [],
    programs: [{ path: "zizmor", reports: `zizmor ${zizmorVersion}` }],
  },
  postgres: {
    name: "postgresql",
    version: newestPostgres,
    license: "PostgreSQL",
    archives: {
      "darwin-arm64": {
        url: postgresArchive(newestPostgres, "darwin-arm64"),
        sha256: "3165a453906bb345f54e189f65db828a76d60e7696191afd26fca6dc73ba51a4",
      },
      "linux-x64": {
        url: postgresArchive(newestPostgres, "linux-x64"),
        sha256: "ec7044fb9e2f1126383a869e463c8028d403d161c6a4a88501f43ca64112b623",
      },
      "linux-arm64": {
        url: postgresArchive(newestPostgres, "linux-arm64"),
        sha256: "256ae47d0e9e0e6e22586643e10ed554b54d5679b6f401ef63d09a0fbc3368d2",
      },
    },
    strip: 1,
    members: (platform) => postgresMembers(newestPostgres, platform),
    programs: [
      { path: "bin/postgres", reports: `postgres (PostgreSQL) ${postgresShort(newestPostgres)}` },
      { path: "bin/initdb", reports: `initdb (PostgreSQL) ${postgresShort(newestPostgres)}` },
    ],
  },
  oldestPostgres: {
    name: "postgresql",
    version: oldestPostgres,
    license: "PostgreSQL",
    archives: {
      "darwin-arm64": {
        url: postgresArchive(oldestPostgres, "darwin-arm64"),
        sha256: "b4f28bbbcb5f195df3f84b5ad9ab8ee60d0fab44e60fdf4b1036f0c7e1451a79",
      },
      "linux-x64": {
        url: postgresArchive(oldestPostgres, "linux-x64"),
        sha256: "2eec5422941fc12339d86c18542753a6b3ca6822149b18d036a05717d5f58e26",
      },
      "linux-arm64": {
        url: postgresArchive(oldestPostgres, "linux-arm64"),
        sha256: "e53127a4c665c2a9e3f4c4d32cb01cb23d393706e2a86b7151d570e9d55d17cb",
      },
    },
    strip: 1,
    members: (platform) => postgresMembers(oldestPostgres, platform),
    programs: [
      { path: "bin/postgres", reports: `postgres (PostgreSQL) ${postgresShort(oldestPostgres)}` },
      { path: "bin/initdb", reports: `initdb (PostgreSQL) ${postgresShort(oldestPostgres)}` },
    ],
  },
  oldNode: {
    name: "oldest-node",
    version: oldNodeVersion,
    license: "MIT",
    archives: {
      "darwin-arm64": {
        url: `${oldNodeRelease}-darwin-arm64.tar.gz`,
        sha256: "372331b969779ab5d15b949884fc6eaf88d5afe87bde8ba881d6400b9100ffc4",
      },
      "linux-x64": {
        url: `${oldNodeRelease}-linux-x64.tar.gz`,
        sha256: "44836872d9aec49f1e6b52a9a922872db9a2b02d235a616a5681b6a85fec8d89",
      },
      "linux-arm64": {
        url: `${oldNodeRelease}-linux-arm64.tar.gz`,
        sha256: "73afc234d558c24919875f51c2d1ea002a2ada4ea6f83601a383869fefa64eed",
      },
    },
    strip: 1,
    members: (platform) =>
      ["bin/node", "lib/node_modules/npm"].map(
        (path) => `node-v${oldNodeVersion}-${platform}/${path}`,
      ),
    programs: [{ path: "bin/node", reports: `v${oldNodeVersion}` }],
  },
  bun: {
    name: "bun",
    version: bunVersion,
    license: "MIT",
    archives: {
      "darwin-arm64": {
        url: bunRelease("darwin-aarch64"),
        sha256: "88c398ee13212e8b189119a2bddc7d240ae4f1252c1d0ae2ac1fd44c921fdcb1",
      },
      "linux-x64": {
        url: bunRelease("linux-x64"),
        sha256: "0c72edca57b0cbf0a07a242daf0ea8ea96711827f042b80a1c383ce1cc51c771",
      },
      "linux-arm64": {
        url: bunRelease("linux-aarch64"),
        sha256: "c3cd56594c9d5d025df87f77c68ad4699a49b52551f0f3232be6f727533fe08c",
      },
    },
    strip: 1,
    members: () => ["package/bin/bun"],
    programs: [{ path: "bin/bun", reports: bunVersion }],
  },
  workerd: {
    name: "workerd",
    version: workerdPin,
    license: "Apache-2.0",
    archives: {
      "darwin-arm64": {
        url: workerdRelease("darwin-arm64"),
        sha256: "f91bfc8d2f648b415ab359df470694f1bd5e2a611596601b5f4c7365796d1472",
      },
      "linux-x64": {
        url: workerdRelease("linux-64"),
        sha256: "b0504de2040bb5abfd552f88cfb60b7965bf5aef67dd013202c39aa7054e9285",
      },
      "linux-arm64": {
        url: workerdRelease("linux-arm64"),
        sha256: "5d24990a93a44970c9523d15e4b72f9ecf6ce7073e2e848cccc7384380651895",
      },
    },
    strip: 1,
    members: () => ["package/bin/workerd"],
    programs: [{ path: "bin/workerd", reports: workerdReports }],
  },
} as const satisfies Record<string, Tool>;

export function currentPlatform(): Platform {
  const name = `${process.platform}-${process.arch}`;
  const platform = platforms.find((candidate) => candidate === name);

  if (platform === undefined) {
    throw new CouldNotRun(`there is no pinned toolchain for ${name}. Use ${platforms.join(", ")}`);
  }

  return platform;
}

export function cacheFolder(root: string): string {
  return join(root, ".cache");
}

export function toolFolder(root: string, tool: Tool, platform = currentPlatform()): string {
  const digest = tool.archives[platform].sha256.slice(0, 12);

  return join(cacheFolder(root), "toolchain", `${tool.name}-${tool.version}-${digest}`);
}

const setupFix = "Run: pnpm run setup";

/** What the doctor says about a program that is not there. */
export const missingProgram = ({ name, version }: Tool, path: string) => ({
  name: path.split("/").at(-1) ?? path,
  problem: `missing, need ${name} ${version}`,
  fix: setupFix,
});

/** The folder of a tool, for whoever needs its programs. */
export function installedTool(root: string, tool: Tool): string {
  const folder = toolFolder(root, tool);
  const gone = tool.programs.find(({ path }) => !existsSync(join(folder, path)));

  if (gone !== undefined) {
    const { name, problem, fix } = missingProgram(tool, gone.path);

    throw new CouldNotRun(`${name}: ${problem}. ${fix}`);
  }

  return folder;
}

export function toolEnvironment(root: string): Record<string, string> {
  const wasi = toolFolder(root, tools.wasi);

  return {
    BLOOD_TOOLCHAIN: "local",
    BLOOD_OFFLINE: "1",
    XDG_CACHE_HOME: cacheFolder(root),
    BLOOD_CC: join(wasi, "bin/clang"),
    BLOOD_WASM_LD: join(wasi, "bin/wasm-ld"),
  };
}
