import { join } from "node:path";

import { CouldNotRun } from "./exit.ts";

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

const bloodVersion = "0.0.22";
const wasiVersion = "35";
const actionlintVersion = "1.7.12";
const zizmorVersion = "1.33.1";
const newestPostgres = "19.0.0";
const oldestPostgres = "15.20.0";

const bloodRelease = `https://github.com/anomalyco/blood/releases/download/v${bloodVersion}/blood-${bloodVersion}`;
const wasiRelease = `https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-${wasiVersion}/wasi-sdk-${wasiVersion}.0`;
const actionlintRelease = `https://github.com/rhysd/actionlint/releases/download/v${actionlintVersion}/actionlint_${actionlintVersion}`;
const zizmorRelease = `https://github.com/zizmorcore/zizmor/releases/download/v${zizmorVersion}/zizmor`;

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

export const tools = {
  blood: {
    name: "blood",
    version: bloodVersion,
    license: "MIT",
    archives: {
      "darwin-arm64": {
        url: `${bloodRelease}-macos-arm64.tar.gz`,
        sha256: "c25990eff1787df0a1be04a66173f5f46c32d0c9c90766ec3b28a70d6f17d5c4",
      },
      "linux-x64": {
        url: `${bloodRelease}-linux-x86_64.tar.gz`,
        sha256: "f2189452575967f00d754e8a9c67dc6a915f9d8e8110b65514dcf52547e20b7b",
      },
      "linux-arm64": {
        url: `${bloodRelease}-linux-arm64.tar.gz`,
        sha256: "2a40114ff137097ea3910351f8859762712af567d5d4387ccf92ed15071da468",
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
  actionlint: {
    name: "actionlint",
    version: actionlintVersion,
    license: "MIT",
    archives: {
      "darwin-arm64": {
        url: `${actionlintRelease}_darwin_arm64.tar.gz`,
        sha256: "aba9ced2dee8d27fecca3dc7feb1a7f9a52caefa1eb46f3271ea66b6e0e6953f",
      },
      "linux-x64": {
        url: `${actionlintRelease}_linux_amd64.tar.gz`,
        sha256: "8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8",
      },
      "linux-arm64": {
        url: `${actionlintRelease}_linux_arm64.tar.gz`,
        sha256: "325e971b6ba9bfa504672e29be93c24981eeb1c07576d730e9f7c8805afff0c6",
      },
    },
    strip: 0,
    members: () => [],
    programs: [{ path: "actionlint", reports: actionlintVersion }],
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
      { path: "bin/postgres", reports: "postgres (PostgreSQL) 19.0" },
      { path: "bin/initdb", reports: "initdb (PostgreSQL) 19.0" },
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
      { path: "bin/postgres", reports: "postgres (PostgreSQL) 15.20" },
      { path: "bin/initdb", reports: "initdb (PostgreSQL) 15.20" },
    ],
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

export function toolEnvironment(root: string): Record<string, string> {
  const wasi = toolFolder(root, tools.wasi);

  return {
    BLOOD_TOOLCHAIN: "local",
    BLOOD_OFFLINE: "1",
    BLOOD_OBJ_CACHE: join(cacheFolder(root), "blood", "objects"),
    XDG_CACHE_HOME: cacheFolder(root),
    BLOOD_CC: join(wasi, "bin/clang"),
    BLOOD_WASM_LD: join(wasi, "bin/wasm-ld"),
  };
}
