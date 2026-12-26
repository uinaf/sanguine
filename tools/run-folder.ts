import { spawn, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";

const kind = "sanguine-run-";
const ours = /^sanguine-(?:run|guard|blood)-[A-Za-z0-9]{6}$/u;
const ownerFile = "owner.pid";
const dayMs = 86_400_000;

const cleanUp = `
  read -r _
  for wait in 0 1 5; do
    sleep "$wait"
    chmod -R u+w "$1"
    rm -rf "$1"
  done
`;

function remove(folder: string): void {
  spawnSync("chmod", ["-R", "u+w", folder]);

  try {
    rmSync(folder, { recursive: true, force: true });
  } catch {}
}

function isInUse(folder: string): boolean {
  const file = join(folder, ownerFile);
  const owner = existsSync(file) ? Number(readFileSync(file, "utf8")) : 0;

  if (!(owner > 0)) {
    return false;
  }

  try {
    return process.kill(owner, 0);
  } catch {
    return false;
  }
}

function removeOld(parent: string): void {
  for (const name of readdirSync(parent).filter((each) => ours.test(each))) {
    const folder = join(parent, name);
    const found = lstatSync(folder, { throwIfNoEntry: false });

    if (
      found?.isDirectory() === true &&
      Date.now() - found.mtimeMs > dayMs &&
      !isInUse(folder)
    ) {
      remove(folder);
    }
  }
}

/**
 * Gives this process and all that it starts one folder for temporary files, and removes it at the end.
 * A run inside another one uses the folder of that one.
 */
export default function useRunFolder(): void {
  const parent = resolve(tmpdir());

  if (basename(parent).startsWith(kind)) {
    return;
  }

  removeOld(parent);

  const folder = mkdtempSync(join(parent, kind));

  writeFileSync(join(folder, ownerFile), `${process.pid}`);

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
