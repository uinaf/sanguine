import { CouldNotRun } from "../../exit.ts";
import type { Parser } from "./parser.ts";
import { kid, kidsOf, type Node } from "./tree.ts";

export function valueOf(construct: Node, name: string): Node | undefined {
  const field = kidsOf(construct, "field").find((candidate) => candidate.text === name);

  return field === undefined ? undefined : kid(field, "value");
}

export const bodyOf = (root: Node): Node => kid(root, "body") ?? root;

function plainText(node: Node | undefined): string | undefined {
  return node?.kind === "Lit" ? /^"([^"\\$]*)"$/u.exec(node.text)?.[1] : undefined;
}

/** A host package gives at least one symbol to its host. An empty list connects nothing. */
export function givesSymbols(manifest: Node): boolean {
  const ffi = valueOf(manifest, "ffi");
  const symbols = ffi === undefined ? undefined : valueOf(ffi, "symbols");

  return symbols?.kind === "List" && symbols.kids.some((symbol) => plainText(symbol) !== "");
}

export function membersIn(path: string, bytes: Uint8Array, parser: Parser): Array<string> {
  const parsed = parser.manifest(bytes);

  const members =
    parsed.tag === "tree"
      ? valueOf(bodyOf(parsed.root), "members")?.kids.map(plainText)
      : undefined;

  if (members === undefined || !members.every((member) => member !== undefined)) {
    throw new CouldNotRun(`cannot read \`members\` in ${path}, so a package could stay unchecked`);
  }

  return members;
}
