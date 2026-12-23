import { resultsOf } from "../fresh.ts";
import type { Rule } from "../rule.ts";
import { type Scope, scopeOf } from "../scope.ts";
import { kid, type Node } from "../tree.ts";
import { calledFunctions, typeOf } from "../types.ts";

const endsWithNothing = new Set(["Assign", "Assert", "While"]);

function isNothing(node: Node, scope: Scope): boolean {
  if (endsWithNothing.has(node.kind) || typeOf(node, scope).name === "()") {
    return true;
  }

  if (node.kind === "Lit" || node.kind === "Tuple") {
    return node.text === "()" || (node.kind === "Tuple" && node.kids.length === 0);
  }

  const found = calledFunctions(node, scope);

  return (
    found !== "constructor" && found.length > 0 && found.every(({ result }) => result.name === "()")
  );
}

export const loopOnce: Rule = {
  id: "loop-once",
  issue: 2119,
  check: (node, scope, { show }) => {
    const body = node.kind === "Loop" ? kid(node, "body") : undefined;

    const tail =
      body === undefined
        ? undefined
        : resultsOf(body, scopeOf(node, body, scope)).find(
            (leaf) => !isNothing(leaf.node, leaf.scope),
          )?.node;

    return tail === undefined
      ? []
      : [
          {
            at: tail,
            message: `The loop body can end with the value of \`${show(tail)}\`, and then the loop stops after one round. Write \`let _ = ${show(tail)}\` to go on, or \`break\` with the value to stop.`,
          },
        ];
  },
};

export const minusLiteral: Rule = {
  id: "minus-literal",
  issue: 1740,
  check: (node, _scope, { show }) => {
    const receiver = kid(node, "receiver");
    const number = receiver?.kind === "Lit" ? show(receiver) : "";

    return node.kind === "DotCall" && number.startsWith("-")
      ? [
          {
            at: node,
            message: `Blood applies the minus first: \`${show(node)}\` means \`(${number}).${node.text}(...)\`. Write \`(${number}).${node.text}(...)\` if you want that, or \`-(${number.slice(1).trim()}.${node.text}(...))\` if you want minus the result.`,
          },
        ]
      : [];
  },
};
