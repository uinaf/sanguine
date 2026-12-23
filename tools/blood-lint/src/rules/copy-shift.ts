import { isCopy, isKnown, lookUp, type Type } from "../knowledge.ts";
import type { Rule } from "../rule.ts";
import type { Scope } from "../scope.ts";
import { dottedName, kid, kidsOf, type Node } from "../tree.ts";
import { isStatic, typeOf } from "../types.ts";

const shifts = new Set(["insert", "remove"]);

function resolvesToVec(node: Node | undefined, scope: Scope): boolean {
  const name = node === undefined ? undefined : dottedName(node);
  const found = name === undefined ? [] : lookUp(scope.knowledge, scope.home, name);

  return found.some(
    (declared) =>
      declared.name === "std.Vec" ||
      (declared.kind === "alias" && declared.type().name === "std.Vec"),
  );
}

const because = (type: Type | undefined): string => (type?.why === undefined ? "" : ` ${type.why}`);

type Shift = { member: string; list: Node | undefined; type: Type };

function shiftIn(node: Node, scope: Scope): Shift | undefined {
  if (!shifts.has(node.text)) {
    return undefined;
  }

  const owner = kid(node, node.kind === "DotCall" ? "receiver" : "base");

  if (owner === undefined) {
    return undefined;
  }

  if (isStatic(owner, scope)) {
    const [list] = kidsOf(node, "arg");

    return resolvesToVec(owner, scope)
      ? { member: node.text, list, type: typeOf(list, scope) }
      : undefined;
  }

  return node.kind === "DotCall"
    ? { member: node.text, list: owner, type: typeOf(owner, scope) }
    : undefined;
}

export const copyShift: Rule = {
  id: "copy-shift",
  issue: 2564,
  check: (node, scope, { show }) => {
    const shift = shiftIn(node, scope);

    if (shift === undefined) {
      return [];
    }

    const { member, list, type } = shift;
    const shown = show(list ?? node);
    const better = `${member}_copy`;

    if (!isKnown(type)) {
      return [
        {
          at: node,
          message: `The lint cannot tell what \`${shown}\` is, and \`Vec.${member}\` is slow for Copy elements. Give \`${shown}\` a written type, or use \`${better}\` if its elements are Copy.${because(type)}`,
        },
      ];
    }

    const copy = type.name === "std.Vec" ? isCopy(scope.knowledge, type.args[0] ?? type) : "no";

    if (copy === "no") {
      return [];
    }

    const element = type.args[0]?.name ?? "?";

    return [
      {
        at: node,
        message:
          copy === "yes"
            ? `\`Vec.${member}\` moves the elements after it one swap at a time. \`${element}\` is Copy, so use \`${better}\`.`
            : `The lint cannot tell if ${element === "?" ? "the element" : `\`${element}\``} is Copy, and \`Vec.${member}\` is slow for Copy elements. Use \`${better}\` if it is, or write the type of \`${shown}\`.${because(type.args[0])}`,
      },
    ];
  },
};
