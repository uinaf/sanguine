import { canName, copiesIn, copiesOf, hasCopyType, partsOf, resultsOf, rootOf } from "../fresh.ts";
import { type FunctionDeclaration, hasView, isCopy, isScalar, readType } from "../knowledge.ts";
import { type Place, type Write, writesOf } from "../places.ts";
import type { Problem, Rule } from "../rule.ts";
import { type Scope, scopeOf, type Source } from "../scope.ts";
import { kid, kidsOf, type Node } from "../tree.ts";
import { calledFunctions, isStatic } from "../types.ts";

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
  return copiesIn(node, scope, true).length === 0 || (hidden && isCall(rootOf(node)));
}

function writesTo(node: Node, scope: Scope, wanted: (write: Write) => boolean): Array<Write> {
  return writesOf(node, scope).filter(wanted);
}

const alwaysRefused = new Set(["If", "Match", "Loop", "Block", "Let", "LetPat"]);

const picksOpenly = ({ node, hidden }: Write): boolean =>
  !hidden && alwaysRefused.has(rootOf(node).kind);

export const mutPlace: Rule = {
  id: "mut-place",
  issue: 1982,
  check: (node, scope) =>
    writesTo(
      node,
      scope,
      (write) => write.place === undefined && (picksOpenly(write) || !changesOnlyNew(write)),
    ).map(({ node: target }) => {
      const root = rootOf(target);
      const picked = picks.get(root.kind) ?? "something that is not a plain local name";

      return {
        at: target,
        message: `This changes ${picked}, so it can change a copy, and the change is lost. Change a plain name, field or element: write the whole call in each branch, as in \`if left { fill(mut a) } else { fill(mut b) }\`, or name the value with \`let\` first.`,
      };
    }),
};

export const isBinding: Rule = {
  id: "is-binding",
  issue: 940,
  check: (node, scope, { show }) =>
    writesTo(node, scope, ({ place }) => place?.binding.origin === "is").map(({ place }) => ({
      at: node,
      message: `\`${place?.binding.name ?? ""}\` comes from an \`is\` test and can hold a copy, so \`${show(node)}\` can change only the copy. Test the call itself, as in \`if open() is .Some(c)\`, or hand a local value over, as in \`if move maybe is .Some(c)\`. To change what a place holds, take the value out with \`move\`, change it and store it back.`,
    })),
};

type Show = (node: Node) => string;

const quoted = ({ node, steps }: Source, show: Show): string =>
  `\`${[node, ...steps].map(show).join("")}\``;

function sourcesOf(copies: Array<Source>, show: Show): Array<string> {
  return [...new Set(copies.map((source) => quoted(source, show)))];
}

function isMovable({ node, root }: Source): boolean {
  return node.kind === "Path" && root?.origin === "own";
}

function adviceFor(copies: Array<Source>, scope: Scope, show: Show): string {
  const sources = sourcesOf(copies, show);
  const isNamed = copies.every((source) => canName(source, scope));
  const [first = ""] = sources;

  const change =
    sources.length > 1
      ? `Write the change once in each branch, with the original name there${isNamed ? `: ${sources.join(", ")}` : ""}.`
      : `Change ${isNamed ? `${first} itself` : "the original by its own name"}.`;

  return copies.every(isMovable)
    ? `${change} If you want a copy, write \`.clone()\`. If you want to take the value, write \`move\` in front of the original.`
    : `${change} If you want a copy, write \`.clone()\` on the original.`;
}

function isPlainChange(node: Node, { binding, steps }: Place, scope: Scope): boolean {
  const { type, origin, copies } = binding;

  return (
    isScalar(type) ||
    (isCopy(scope.knowledge, type) === "yes" &&
      ((node.kind === "Assign" && steps.length === 0) ||
        (origin === "copy" && copies.every((source) => isCall(rootOf(source.node))))))
  );
}

function changedCopy(node: Node, write: Write, show: Show): Array<Problem> {
  const { place, scope } = write;

  if (
    place === undefined ||
    ["own", "lent", "is"].includes(place.binding.origin) ||
    isPlainChange(node, place, scope)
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

  const sources = sourcesOf(copies, show);

  return [
    {
      at: node,
      message: `\`${name}\` can be a silent copy of ${sources.join(" or ")}, so \`${change}\` can change only the copy. ${adviceFor(copies, scope, show)}`,
      issue: sources.length > 1 ? 6929 : 649,
    },
  ];
}

type Kept = { value: Node; scope: Scope; around: Scope };

const keeps =
  (index: number) =>
  ({ params }: FunctionDeclaration): boolean =>
    params[index]?.access === "move";

function givenAway(node: Node, scope: Scope): Array<Node> {
  const found = calledFunctions(node, scope);

  if (found === "constructor" || found.length === 0) {
    return [];
  }

  const receiver = kid(node, "receiver");
  const isMethod = receiver !== undefined && !isStatic(receiver, scope);

  const args = kidsOf(node, "arg").filter(
    ({ access }, index) => access === "view" && found.some(keeps(isMethod ? index + 1 : index)),
  );

  return isMethod && found.every(keeps(0)) ? [receiver, ...args] : args;
}

function keptBy(node: Node, scope: Scope): Array<Kept> {
  const here = (value: Node): Kept => ({
    value,
    scope: scopeOf(node, value, scope),
    around: scope,
  });

  switch (node.kind) {
    case "Assign":
    case "Continue":
    case "Fail":
      return kidsOf(node, "value").map(here);
    case "Call":
    case "DotCall":
      return givenAway(node, scope).map(here);
    case "Fn": {
      const body = kid(node, "body");
      const result = kid(node, "return");

      if (body === undefined || result === undefined) {
        return [];
      }

      const type = readType(scope.knowledge, scope.home, result);

      if (hasView(type) || isCopy(scope.knowledge, type) === "yes") {
        return [];
      }

      return [here(body), ...returnedIn(body, scopeOf(node, body, scope), scope)];
    }

    default:
      return [];
  }
}

function returnedIn(node: Node, scope: Scope, around: Scope): Array<Kept> {
  if (node.kind === "Closure") {
    return [];
  }

  return node.kids.flatMap((child) => {
    const inner = scopeOf(node, child, scope);

    return node.kind === "Return"
      ? [{ value: child, scope: inner, around }]
      : returnedIn(child, inner, around);
  });
}

const reads = new Set(["Binary", "LetPat", "Match"]);

function partsBelow(node: Node, scope: Scope): Array<Kept> {
  return node.kids.flatMap((child) => {
    if (child.kind === "Tuple" && child.role !== "body" && reads.has(node.kind)) {
      return [];
    }

    const inner = scopeOf(node, child, scope);

    return (partsOf(child, inner) ?? []).map((value) => ({ value, scope: inner, around: inner }));
  });
}

function silentStore({ value, scope, around }: Kept, show: Show): Array<Problem> {
  return resultsOf(value, scope).flatMap((leaf) => {
    const { node } = leaf;

    if (
      node.kind === "Move" ||
      node.access === "move" ||
      partsOf(node, leaf.scope) !== undefined ||
      hasCopyType(node, leaf.scope)
    ) {
      return [];
    }

    const copies = copiesOf(leaf, around);
    const kept = sourcesOf(copies, show).join(" or ");

    return copies.length === 0
      ? []
      : [
          {
            at: node,
            message: `\`${show(node)}\` is not plainly new, so this keeps a silent copy of ${kept === `\`${show(node)}\`` ? "it" : kept}. ${copies.every(isMovable) ? "Write `move` in front of it to hand the value over, or `.clone()` after it if you want a copy." : "If you want a copy, write `.clone()`. If you want to change the original, change it where it is."}`,
          },
        ];
  });
}

function movedCopy(node: Node, scope: Scope, show: Show): Array<Problem> {
  return node.kids
    .filter(({ access, role }) => access === "move" && role !== "param")
    .flatMap((child) => {
      const copies = copiesIn(child, scope);

      return copies.length === 0 || partsOf(child, scope) !== undefined || hasCopyType(child, scope)
        ? []
        : [
            {
              at: child,
              message: `\`move ${show(child)}\` takes only a silent copy of ${sourcesOf(copies, show).join(" or ")}, and the original stays. ${adviceFor(copies, scope, show)}`,
            },
          ];
    });
}

export const elementCopy: Rule = {
  id: "element-copy",
  issue: 649,
  check: (node, scope, { show }) => [
    ...[...keptBy(node, scope), ...partsBelow(node, scope)].flatMap((kept) =>
      silentStore(kept, show),
    ),
    ...movedCopy(node, scope, show),
    ...writesOf(node, scope).flatMap((write) => changedCopy(node, write, show)),
  ],
};
