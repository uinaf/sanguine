import { cp } from "node:fs/promises";
import { join } from "node:path";

const source = join(import.meta.dirname, "../..");

const paths = [
  ...["tools", "package.json", ".node-version"],
  ...["blood/workspace.blood", "packages/journal/package.json"],
];

export const copyTools = (root: string): Promise<Array<void>> =>
  Promise.all(paths.map((path) => cp(join(source, path), join(root, path), { recursive: true })));
