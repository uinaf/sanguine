import { limits } from "./budget.ts";

export type Tree = {
  readonly start: string;
  readonly files: ReadonlyArray<{ readonly path: string; readonly size: number }>;
};

export type Refusal =
  | { tag: "too_many_files"; files: number; most: number }
  | { tag: "bad_path"; path: string }
  | { tag: "bad_size"; path: string; size: number }
  | { tag: "file_too_large"; path: string; size: number; most: number }
  | { tag: "revision_too_large"; size: number; most: number }
  | { tag: "same_path"; paths: [string, string] }
  | { tag: "file_is_folder"; file: string; inside: string }
  | { tag: "no_start"; start: string };

/** The form of a path without its length, because a limit can change and a stored path cannot. */
export const isPath = (path: string): boolean =>
  path.isWellFormed() &&
  !/[\\\p{Cc}]/u.test(path) &&
  path.split("/").every((part) => part !== "" && part !== "." && part !== "..");

const bytesIn = (text: string): number => new TextEncoder().encode(text).length;

const fold = (path: string): string =>
  path
    .normalize("NFD")
    .split("ı")
    .map((part) => part.toLowerCase().toUpperCase().toLowerCase())
    .join("ı");

function findCollision(paths: ReadonlyArray<string>): Refusal | undefined {
  const files = new Map<string, string>();

  for (const path of paths) {
    const key = fold(path);
    const other = files.get(key);

    if (other !== undefined) {
      return { tag: "same_path", paths: [other, path] };
    }

    files.set(key, path);
  }

  for (const [key, path] of files) {
    for (let end = key.indexOf("/"); end !== -1; end = key.indexOf("/", end + 1)) {
      const file = files.get(key.slice(0, end));

      if (file !== undefined) {
        return { tag: "file_is_folder", file, inside: path };
      }
    }
  }

  return undefined;
}

/** Says why a new tree cannot be saved, or nothing. */
export function checkTree({ start, files }: Tree): Refusal | undefined {
  if (files.length > limits.files) {
    return { tag: "too_many_files", files: files.length, most: limits.files };
  }

  const bad = files.find(({ path }) => !isPath(path) || bytesIn(path) > limits.pathBytes);

  if (bad !== undefined) {
    return { tag: "bad_path", path: bad.path };
  }

  const wrong = files.find((file) => !Number.isSafeInteger(file.size) || file.size < 0);

  if (wrong !== undefined) {
    return { tag: "bad_size", path: wrong.path, size: wrong.size };
  }

  const large = files.find((file) => file.size > limits.fileBytes);

  if (large !== undefined) {
    const { path, size } = large;

    return { tag: "file_too_large", path, size, most: limits.fileBytes };
  }

  const size = files.reduce((sum, file) => sum + file.size, 0);

  if (size > limits.revisionBytes) {
    return { tag: "revision_too_large", size, most: limits.revisionBytes };
  }

  const collision = findCollision(files.map(({ path }) => path));

  if (collision !== undefined) {
    return collision;
  }

  return files.some(({ path }) => path === start) ? undefined : { tag: "no_start", start };
}
