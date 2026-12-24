import { realpathSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";

const root = realpathSync.native(join(import.meta.dirname, "../.."));

function follow(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return join(follow(dirname(path)), basename(path));
  }
}

export function onePath(path: string): string {
  return relative(root, follow(resolve(root, path)));
}
