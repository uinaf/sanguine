import { isCopy } from "../knowledge.ts";
import { writesOf } from "../places.ts";
import type { Rule } from "../rule.ts";
import { kid, type Node } from "../tree.ts";

const picks = new Map([
  ["If", "an `if`"],
  ["Match", "a `match`"],
  ["Loop", "a `loop`"],
  ["For", "a `for`"],
  ["While", "a `while`"],
  ["Block", "a block"],
  ["Try", "a `try`"],
  ["Default", "a `??`"],
]);

function pickedBy(node: Node): string | undefined {
  const base = ["Field", "Index", "ByteSlice"].includes(node.kind) ? kid(node, "base") : undefined;

  return base === undefined ? picks.get(node.kind) : pickedBy(base);
}

export const mutPlace: Rule = {
  id: "mut-place",
  issue: 1982,
  check: (node) =>
    node.kids.flatMap((child) => {
      const picked = child.access === "mut" ? pickedBy(child) : undefined;

      return picked === undefined
        ? []
        : [
            {
              at: child,
              message: `\`mut\` before ${picked} changes a copy, and the change is lost. Put \`mut\` on a plain name, field or element: write the whole call in each branch, as in \`if left { fill(mut a) } else { fill(mut b) }\`.`,
            },
          ];
    }),
};

export const isBinding: Rule = {
  id: "is-binding",
  issue: 940,
  check: (node, scope, { knowledge, show }) =>
    writesOf(knowledge, node, scope)
      .filter(({ binding }) => binding.origin === "is")
      .map(({ binding }) => ({
        at: node,
        message: `\`${binding.name}\` comes from an \`is\` test and holds a copy, so \`${show(node)}\` can change only the copy. Take the value out, change it and store it back.`,
      })),
};

export const elementCopy: Rule = {
  id: "element-copy",
  issue: 649,
  check: (node, scope, { knowledge, show }) =>
    writesOf(knowledge, node, scope).flatMap(({ binding, steps }) => {
      const { copyOf } = binding;
      const replaced = node.kind === "Assign" && steps.length === 0;

      return copyOf === undefined || replaced || isCopy(knowledge, binding.type) === "yes"
        ? []
        : [
            {
              at: node,
              message: `\`${binding.name}\` is a silent copy of \`${show(copyOf)}\`, so \`${show(node)}\` can change only the copy. Change \`${show(copyOf)}\` directly, or write \`.clone()\` if you want a copy.`,
            },
          ];
    }),
};
