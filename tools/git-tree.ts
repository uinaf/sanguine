import { createHash } from "node:crypto";
import { lstat, readdir, readFile, readlink } from "node:fs/promises";
import { join } from "node:path";

const idOf = (kind: "blob" | "tree", bytes: Uint8Array): Buffer =>
  createHash("sha1").update(`${kind} ${bytes.length}\0`).update(bytes).digest();

async function readFileOrLink(path: string): Promise<{ mode: string; id: Buffer }> {
  const about = await lstat(path);

  if (about.isSymbolicLink()) {
    return { mode: "120000", id: idOf("blob", Buffer.from(await readlink(path))) };
  }

  const isProgram = (about.mode & 0o100) !== 0;

  return { mode: isProgram ? "100755" : "100644", id: idOf("blob", await readFile(path)) };
}

async function readTree(folder: string): Promise<Buffer> {
  const entries = (await readdir(folder, { withFileTypes: true }))
    .map((entry) => ({
      entry,
      order: Buffer.from(`${entry.name}${entry.isDirectory() ? "/" : ""}`),
    }))
    .toSorted((one, other) => Buffer.compare(one.order, other.order));

  const lines: Array<Buffer> = [];

  for (const { entry } of entries) {
    const path = join(folder, entry.name);

    const { mode, id } = entry.isDirectory()
      ? { mode: "40000", id: await readTree(path) }
      : await readFileOrLink(path);

    lines.push(Buffer.from(`${mode} ${entry.name}\0`), id);
  }

  return idOf("tree", Buffer.concat(lines));
}

/** The id that git gives a folder with these files. `git rev-parse COMMIT:FOLDER` says the same. */
export const treeId = async (folder: string): Promise<string> =>
  (await readTree(folder)).toString("hex");
