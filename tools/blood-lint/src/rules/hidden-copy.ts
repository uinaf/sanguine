import { canName, copiesIn, rootOf } from "../fresh.ts";
import { isCopy } from "../knowledge.ts";
import { type Write, writesOf } from "../places.ts";
import type { Problem, Rule } from "../rule.ts";
import type { Scope } from "../scope.ts";
import type { Node } from "../tree.ts";

const picks = new Map([
  ["If", "an `if`"],
  ["Match", "a `match`"],
  ["Loop", "a `loop`"],
  ["For", "a `for`"],
  ["While", "a `while`"],
  ["Block", "a block"],
  ["Let", "a block"],
  ["LetPat", "a block"],
  ["Try", "a `try`"],
  ["Default", "a `??`"],
]);

const isCall = (node: Node): boolean => node.kind === "Call" || node.kind === "DotCall";

function changesOnlyNew({ node, scope, hidden }: Write): boolean {
  return copiesIn(node, scope).length === 0 || (hidden && isCall(rootOf(node)));
}

function writesTo(node: Node, scope: Scope, wanted: (write: Write) => boolean): Array<Write> {
  return writesOf(node, scope).filter(wanted);
}

function onlyRenames(node: Node, { place }: Write): boolean {
  return node.kind === "Assign" && place?.steps.length === 0;
}

export const mutPlace: Rule = {
  id: "mut-place",
  issue: 1982,
  check: (node, scope) =>
    writesTo(node, scope, (write) => write.place === undefined && !changesOnlyNew(write)).map(
      ({ node: target }) => {
        const root = rootOf(target);
        const picked = picks.get(root.kind) ?? "something that is not a plain local name";

        return {
          at: target,
          message: `This changes ${picked}, so it can change a copy, and the change is lost. Change a plain name, field or element: write the whole call in each branch, as in \`if left { fill(mut a) } else { fill(mut b) }\`, or name the value with \`let\` first.`,
        };
      },
    ),
};

export const isBinding: Rule = {
  id: "is-binding",
  issue: 940,
  check: (node, scope, { show }) =>
    writesTo(node, scope, ({ place }) => place?.binding.origin === "is").map(({ place }) => ({
      at: node,
      message: `\`${place?.binding.name ?? ""}\` comes from an \`is\` test and holds a copy, so \`${show(node)}\` can change only the copy. Take the value out with \`move\`, change it and store it back.`,
    })),
};

function silentCopy(node: Node, write: Write, show: (node: Node) => string): Array<Problem> {
  const { place, scope } = write;

  if (
    place === undefined ||
    place.binding.origin === "own" ||
    place.binding.origin === "is" ||
    onlyRenames(node, write) ||
    isCopy(scope.knowledge, place.binding.type) === "yes"
  ) {
    return [];
  }

  const { name, origin, copies } = place.binding;
  const change = show(node);

  if (origin === "read") {
    return [
      {
        at: node,
        message: `\`${name}\` only lends the value, so \`${change}\` can change a copy. Take it as \`mut\` or \`move\`, or change the original by its full name.`,
      },
    ];
  }

  const sources = [
    ...new Set(copies.map(({ node: from, steps }) => `\`${[from, ...steps].map(show).join("")}\``)),
  ];

  const named = copies.every((source) => canName(source, scope));

  const meant =
    "If you want a copy, write `.clone()`. If you want to take the value, write `move`.";

  const start = `\`${name}\` can be a silent copy of ${sources.join(" or ")}, so \`${change}\` can change only the copy.`;

  if (sources.length > 1) {
    return [
      {
        at: node,
        message: `${start} Write the change once in each branch, with the original name there${named ? `: ${sources.join(", ")}` : ""}. ${meant}`,
        issue: 2791,
      },
    ];
  }

  return [
    {
      at: node,
      message: `${start} Change ${named ? sources.join() : "the original"} by its own name. ${meant}`,
    },
  ];
}

export const elementCopy: Rule = {
  id: "element-copy",
  issue: 649,
  check: (node, scope, { show }) =>
    writesOf(node, scope).flatMap((write) => silentCopy(node, write, show)),
};
