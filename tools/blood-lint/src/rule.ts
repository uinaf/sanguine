import type { Knowledge } from "./knowledge.ts";
import type { Scope } from "./scope.ts";
import type { Node } from "./tree.ts";

export type Context = { knowledge: Knowledge; show: (node: Node) => string };

export type Problem = { at: Node; message: string };

export type Rule = {
  id: string;
  issue: number | undefined;
  check: (node: Node, scope: Scope, context: Context) => Array<Problem>;
};
