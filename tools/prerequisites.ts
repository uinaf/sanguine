import { readFile } from "node:fs/promises";
import { join } from "node:path";

export type Finding =
  | { tag: "right"; name: string; version: string }
  | { tag: "wrong"; name: string; problem: string; fix: string };

function readVersion(text: string): { major: number; minor: number; patch: number } | undefined {
  const parts = /^v?(?<major>\d+)\.(?<minor>\d+)\.(?<patch>\d+)/u.exec(text.trim())?.groups;

  return parts === undefined
    ? undefined
    : {
        major: Number(parts["major"]),
        minor: Number(parts["minor"]),
        patch: Number(parts["patch"]),
      };
}

export function compareNode(actual: string, wanted: string): Finding {
  const have = readVersion(actual);
  const want = readVersion(wanted);

  if (
    have !== undefined &&
    want !== undefined &&
    have.major === want.major &&
    (have.minor > want.minor || (have.minor === want.minor && have.patch >= want.patch))
  ) {
    return { tag: "right", name: "Node", version: actual };
  }

  return {
    tag: "wrong",
    name: "Node",
    problem: `found ${actual}, need ${wanted.trim()} or newer in the same major version`,
    fix: `Install Node ${wanted.trim()} from https://nodejs.org or with your version manager. It reads .node-version`,
  };
}

export async function checkNode(root: string): Promise<Finding> {
  return compareNode(process.version, await readFile(join(root, ".node-version"), "utf8"));
}

export function comparePnpm(actual: string | undefined, packageJson: string): Finding {
  const wanted = /"packageManager":\s*"pnpm@(?<version>[^"+]+)/u.exec(packageJson)?.groups?.[
    "version"
  ];

  if (actual !== undefined && actual === wanted) {
    return { tag: "right", name: "pnpm", version: actual };
  }

  return {
    tag: "wrong",
    name: "pnpm",
    problem: `found ${actual ?? "nothing"}, need ${wanted ?? "a packageManager field in package.json"}`,
    fix: "Install pnpm from https://pnpm.io/installation. It then switches to the right version by itself",
  };
}
