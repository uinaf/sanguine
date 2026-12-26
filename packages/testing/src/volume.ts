import { execFileSync } from "node:child_process";
import {
  closeSync,
  fsyncSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  rmSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { is, object, picklist } from "valibot";

const NoSpace = object({ code: picklist(["ENOSPC", "EDQUOT"]) });
const usualMegabytes = 16;
const quietRounds = 5;
const betweenMs = 100;
const commandMs = 20_000;

const run = (program: string, ...args: ReadonlyArray<string>): void => {
  execFileSync(program, args, { stdio: ["ignore", "ignore", "pipe"], timeout: commandMs });
};

const asRoot = (...command: ReadonlyArray<string>): void => {
  const [program = "", ...args] =
    process.getuid?.() === 0 ? command : ["sudo", "--non-interactive", ...command];

  run(program, ...args);
};

function mayMount(): boolean {
  if (process.platform === "darwin") {
    return true;
  }

  try {
    asRoot("true");

    return process.platform === "linux";
  } catch {
    return false;
  }
}

/**
 * Linux lets only root mount a volume. Where CI runs, a test that needs one fails and is never skipped.
 * Its file ends with `.disk.test.ts`, because no other task of CI may use `sudo`.
 */
export const hasSmallVolumes = process.env["CI"] !== undefined || mayMount();

export type SmallVolume = Disposable & {
  readonly folder: string;
  /** Leaves no free byte, or so many. A Mac frees blocks of an earlier write a moment later, so it looks again. */
  readonly fill: (leaveBytes?: number) => Promise<void>;
  readonly makeSpace: () => void;
};

function insist(work: () => void): void {
  for (let left = 4; ; left -= 1) {
    try {
      work();

      return;
    } catch (error) {
      if (left === 0) {
        throw error;
      }
    }
  }
}

function mount(image: string, folder: string, megabytes: number): () => void {
  if (process.platform === "darwin") {
    const name = basename(dirname(image));
    const size = `${megabytes}m`;

    insist(() => {
      run("hdiutil", "create", "-ov", "-size", size, "-fs", "APFS", "-volname", name, image);
    });
    run("hdiutil", "attach", "-nobrowse", "-mountpoint", folder, image);

    return () => {
      run("hdiutil", "detach", "-force", folder);
    };
  }

  const owner = `root_owner=${process.getuid?.() ?? 0}:${process.getgid?.() ?? 0}`;

  run("truncate", "--size", `${megabytes}M`, image);
  run("mkfs.ext4", "-q", "-m", "0", "-E", owner, image);
  asRoot("mount", "-o", "loop,nosuid,nodev", image, folder);

  return () => {
    asRoot("umount", "--lazy", folder);
  };
}

/**
 * A real disk of its own that a test can fill. On Linux it has ext4: in memory (tmpfs), SQLite opens its
 * file on a full disk where ext4 ends the process.
 */
export function openSmallVolume(megabytes = usualMegabytes): SmallVolume {
  const around = mkdtempSync(join(tmpdir(), "sanguine-volume-"));
  const folder = join(around, "volume");
  const filling = join(folder, "filling");
  const opened = new DisposableStack();

  opened.defer(() => {
    rmSync(around, { recursive: true, force: true });
  });

  try {
    mkdirSync(folder);
    opened.defer(mount(join(around, "small.dmg"), folder, megabytes));
  } catch (error) {
    opened.dispose();
    throw error;
  }

  return {
    folder,
    fill: async (leaveBytes = 0) => {
      const spare = join(folder, "spare");

      writeFileSync(spare, new Uint8Array(leaveBytes));

      for (let quiet = 0; quiet < quietRounds;) {
        quiet = writeUntilFull(filling) === 0 ? quiet + 1 : 0;
        await sleep(betweenMs);
      }

      rmSync(spare);
    },
    makeSpace: () => {
      rmSync(filling);
    },
    [Symbol.dispose]: () => {
      opened.dispose();
    },
  };
}

function untilFull(write: () => void): void {
  try {
    write();
  } catch (error) {
    if (!is(NoSpace, error)) {
      throw error;
    }
  }
}

function writeUntilFull(path: string): number {
  const file = openSync(path, "a");
  let written = 0;

  try {
    for (const size of [65_536, 512, 1]) {
      const bytes = new Uint8Array(size);

      untilFull(() => {
        for (;;) {
          written += writeSync(file, bytes);
        }
      });
    }

    untilFull(() => {
      fsyncSync(file);
    });
  } finally {
    closeSync(file);
  }

  return written;
}
