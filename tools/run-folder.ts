import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

const kind = "sanguine-run-";
const ours = /^sanguine-(?:run|guard|blood)-/u;
const dayMs = 86_400_000;

const cleanUp = `
  read -r _
  for wait in 0 1 5; do
    sleep "$wait"
    chmod -R u+w "$1"
    rm -rf "$1"
  done
`;

/** The guard makes its copies read-only. What still gets new files here goes with the next try. */
function remove(folder: string): void {
  spawnSync("chmod", ["-R", "u+w", folder]);

  try {
    rmSync(folder, { recursive: true, force: true });
  } catch {}
}

function removeOld(parent: string): void {
  for (const name of readdirSync(parent).filter((each) => ours.test(each))) {
    const folder = join(parent, name);
    const made = statSync(folder, { throwIfNoEntry: false })?.mtimeMs ?? Infinity;

    if (Date.now() - made > dayMs) {
      remove(folder);
    }
  }
}

/**
 * Gives this process and all that it starts one folder for temporary files, and removes it at the end.
 * A run inside another one uses the folder of that one.
 */
export default function useRunFolder(): void {
  const parent = tmpdir();

  if (basename(parent).startsWith(kind)) {
    return;
  }

  removeOld(parent);

  const folder = mkdtempSync(join(parent, kind));

  const cleaner = spawn("/bin/sh", ["-c", cleanUp, "sh", folder], {
    ...{ cwd: "/", detached: true },
    stdio: ["pipe", "ignore", "ignore"],
  });

  cleaner.unref();
  process.once("exit", () => {
    remove(folder);
  });
  process.env["TMPDIR"] = folder;
}
