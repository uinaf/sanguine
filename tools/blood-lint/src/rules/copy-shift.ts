import { isCopy, type Type } from "../knowledge.ts";
import type { Rule } from "../rule.ts";
import { find } from "../scope.ts";
import { dottedName, kid, kidsOf, lastName } from "../tree.ts";
import { typeOf } from "../types.ts";

const argumentCount = new Map([
  ["insert", 2],
  ["remove", 1],
]);

export const copyShift: Rule = {
  id: "copy-shift",
  issue: undefined,
  check: (node, scope, { knowledge, show }) => {
    const receiver = kid(node, "receiver");
    const wanted = argumentCount.get(node.text);

    if (node.kind !== "DotCall" || receiver === undefined || wanted === undefined) {
      return [];
    }

    const name = dottedName(receiver);
    const isStatic = name !== undefined && find(scope, name.split(".")[0] ?? "") === undefined;
    const args = kidsOf(node, "arg");
    const list = isStatic ? args[0] : receiver;

    if ((isStatic && lastName(name) !== "Vec") || args.length !== wanted + (isStatic ? 1 : 0)) {
      return [];
    }

    const type: Type | undefined = typeOf(knowledge, list, scope);
    const shown = show(list ?? receiver);
    const better = `${node.text}_copy`;

    if (type === undefined) {
      return [
        {
          at: node,
          message: `The lint cannot tell what \`${shown}\` is, and \`Vec.${node.text}\` is slow for Copy elements. Give \`${shown}\` a written type, or use \`${better}\` if its elements are Copy.`,
        },
      ];
    }

    const copy = type.name === "Vec" ? isCopy(knowledge, type.args[0]) : "no";

    if (copy === "no") {
      return [];
    }

    const element = type.args[0]?.name ?? "the element";

    return [
      {
        at: node,
        message:
          copy === "yes"
            ? `\`Vec.${node.text}\` moves the elements after it one swap at a time. \`${element}\` is Copy, so use \`${shown}.${better}(...)\`.`
            : `The lint cannot tell if \`${element}\` is Copy, and \`Vec.${node.text}\` is slow for Copy elements. Use \`${better}\` if it is, or a \`Vec\` of a type that is clearly not Copy.`,
      },
    ];
  },
};
