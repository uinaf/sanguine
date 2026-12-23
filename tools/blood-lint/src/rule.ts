import type { Scope } from "./scope.ts";
import type { Node } from "./tree.ts";

export type Context = { show: (node: Node) => string };

export type Problem = { at: Node; message: string; issue?: number };

export type Rule = {
  id: string;
  issue: number | undefined;
  check: (node: Node, scope: Scope, context: Context) => Array<Problem>;
};
