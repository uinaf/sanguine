import { limits } from "./budget.ts";
import { digestOf } from "./digest.ts";
import { type Files, hexOf } from "./files.ts";
import type { Logs } from "./logs.ts";
import type { Memory } from "./memory.ts";
import { nameRevision, readRevision, type Revision } from "./revision.ts";

export type Stored = {
  readonly name: string;
  readonly position: number;
  readonly revision: Revision;
};

export type Shelf = {
  readonly folderOf: (artifact: string) => Promise<string>;
  readonly open: (artifact: string, position: number) => Promise<Stored | undefined>;
  /** Reads the whole file into memory. */
  readonly isWhole: (artifact: string, name: string, digest: string) => Promise<boolean>;
};

export type ShelfParts = {
  readonly canvas: string;
  readonly logs: Pick<Logs, "head" | "read">;
  readonly files: Pick<Files, "get">;
};

/** What a canvas has stored of its artifacts: the entries, and the files that they name. */
export function openShelf({ canvas, logs, files }: ShelfParts): Shelf {
  const folderOf = async (artifact: string): Promise<string> =>
    `${await hexOf(canvas)}/${await hexOf(artifact)}`;

  return {
    folderOf,
    open: async (artifact, position) => {
      const entry = await logs.read(artifact, position);

      return entry === undefined
        ? undefined
        : { name: await nameRevision(position, entry), position, revision: readRevision(entry) };
    },
    isWhole: async (artifact, name, digest) => {
      const content = await files.get(`${await folderOf(artifact)}/${name}`);

      return content !== "missing" && (await digestOf(content)) === digest;
    },
  };
}

export type WholeRevision =
  | { readonly tag: "whole"; readonly revision: string }
  | { readonly tag: "none" }
  | { readonly tag: "busy" }
  | { readonly tag: "stopped" };

/** For a person whose revision is damaged: the newest one of which every file is right. */
export async function findWhole(
  { memory, stopped, ...parts }: ShelfParts & { memory: Memory; stopped: AbortSignal },
  artifact: string,
): Promise<WholeRevision> {
  const shelf = openShelf(parts);
  const slot = await memory.take(limits.fileBytes, stopped);

  if (slot.tag !== "slot") {
    return slot;
  }

  const isRight = async ({ revision }: Stored): Promise<boolean> => {
    for (const { name, digest } of revision.files) {
      stopped.throwIfAborted();

      if (!(await shelf.isWhole(artifact, name, digest))) {
        return false;
      }
    }

    stopped.throwIfAborted();

    return true;
  };

  try {
    const head = await parts.logs.head(artifact);

    for (let back = 0; back < limits.revisionsBack && back < head; back += 1) {
      const stored = await shelf.open(artifact, head - back);

      if (stored !== undefined && (await isRight(stored))) {
        return { tag: "whole", revision: stored.name };
      }
    }

    stopped.throwIfAborted();

    return { tag: "none" };
  } catch (error) {
    if (stopped.aborted) {
      return { tag: "stopped" };
    }

    throw error;
  } finally {
    slot.release();
  }
}
