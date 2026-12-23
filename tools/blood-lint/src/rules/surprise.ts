import { returnsNothing } from "../knowledge.ts";
import type { Context, Rule } from "../rule.ts";
import { dottedName, kid, kidsOf, lastName, type Node } from "../tree.ts";
import { type Scope, walk } from "../scope.ts";
import { typeOf } from "../types.ts";

const endsWithNothing = new Set([
  "Assign",
  "Assert",
  "Break",
  "Continue",
  "Fail",
  "For",
  "Return",
  "While",
]);

function tailOf(node: Node, scope: Scope, context: Context): Node | undefined {
  const { knowledge } = context;

  const role = (...names: Array<string>): Array<Node> =>
    node.kids.filter((child) => names.includes(child.role));

  const firstOf = (nodes: Array<Node>): Node | undefined => {
    for (const next of nodes) {
      const found = tailOf(next, scope, context);

      if (found !== undefined) {
        return found;
      }
    }

    return undefined;
  };

  if (endsWithNothing.has(node.kind) || (node.kind === "Lit" && node.text === "()")) {
    return undefined;
  }

  switch (node.kind) {
    case "Block":
      return firstOf(role("tail"));
    case "Let":
    case "LetPat":
    case "Defer":
    case "Errdefer":
    case "Provide":
    case "Scope":
      return firstOf(role("body"));
    case "If":
      return kid(node, "else") === undefined ? undefined : firstOf(role("then", "else"));
    case "Match":
      return firstOf(kidsOf(node, "arm").flatMap((arm) => kidsOf(arm, "body")));
    case "Try":
      return firstOf([
        ...role("body"),
        ...kidsOf(node, "arm").flatMap((arm) => kidsOf(arm, "body")),
      ]);
    case "Propagate":
      return firstOf(role("operand"));
    case "Tuple":
      return node.kids.length === 0 ? undefined : node;
    case "Loop": {
      let valued = false;

      walk(knowledge, node, scope, (inner) => {
        valued ||= inner.kind === "Break" && inner.kids.length > 0;
      });

      return valued ? node : undefined;
    }

    case "Call": {
      const name = dottedName(kid(node, "callee") ?? node);

      return name !== undefined && returnsNothing(knowledge, name, "") ? undefined : node;
    }

    case "DotCall": {
      const receiver = kid(node, "receiver");

      const owner =
        typeOf(knowledge, receiver, scope)?.name ??
        lastName((receiver === undefined ? undefined : dottedName(receiver)) ?? "");

      return returnsNothing(knowledge, node.text, owner) ? undefined : node;
    }

    default:
      return node;
  }
}

export const loopOnce: Rule = {
  id: "loop-once",
  issue: 2119,
  check: (node, scope, context) => {
    const body = node.kind === "Loop" ? kid(node, "body") : undefined;
    const tail = body === undefined ? undefined : tailOf(body, scope, context);

    return tail === undefined
      ? []
      : [
          {
            at: tail,
            message: `The loop body can end with the value of \`${context.show(tail)}\`, and then the loop stops after one round. Write \`let _ = ${context.show(tail)}\` to go on, or \`break\` with the value to stop.`,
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
