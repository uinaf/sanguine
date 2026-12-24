import { rootOf } from "../fresh.ts";
import { hasView, isScalar } from "../knowledge.ts";
import { type Place, type Write, writesOf } from "../places.ts";
import type { Rule } from "../rule.ts";
import { type Binding, find, holds, type Scope, scopeOf } from "../scope.ts";
import { kid, type Node } from "../tree.ts";
import { calledFunctions } from "../types.ts";

const rounds = new Set(["For", "While", "Loop", "Comprehension", "Closure"]);
const atTheEnd = new Set(["Defer", "Errdefer"]);

type Round = { node: Node; scope: Scope };

type Branches = ReadonlyMap<Node, Node>;

type Use = { binding: Binding; at: number; branches: Branches };

type Change = { binding: Binding; node: Node; round: Node | undefined; branches: Branches };

type At = {
  scope: Scope;
  around: ReadonlyArray<Round>;
  branches: Branches;
  isLate: boolean;
  isDropped: boolean;
};

const isBranch = (node: Node, child: Node): boolean =>
  child.kind === "Arm" || (node.kind === "If" && ["then", "else"].includes(child.role));

function dropsResult(node: Node, child: Node): boolean {
  return (
    (node.kind === "Block" && child.role === "statement") ||
    (child.role === "value" &&
      ((node.kind === "Let" && node.text === "_") ||
        (node.kind === "LetPat" && kid(node, "pattern")?.kind === "AnyPattern")))
  );
}

function onlyChanges(
  node: Node,
  { hidden }: Write,
  writes: number,
  { scope, isDropped }: At,
): boolean {
  if (node.kind === "Assign") {
    return true;
  }

  const found = calledFunctions(node, scope);

  return (
    writes === 1 &&
    found !== "constructor" &&
    found.length > 0 &&
    found.every(({ result, fails, params }) => {
      const access = hidden ? params[0]?.access : "mut";

      return (isDropped || result.name === "()") && !fails && access === "mut";
    })
  );
}

function changeIn(node: Node, at: At): Place | undefined {
  const { scope } = at;
  const writes = writesOf(node, scope);
  const [write] = writes;
  const place = write?.place;

  return write !== undefined &&
    place !== undefined &&
    place.binding.origin === "own" &&
    place.binding.isNamedCopy &&
    !isScalar(place.binding.type) &&
    !hasView(place.binding.type) &&
    onlyChanges(node, write, writes.length, at)
    ? place
    : undefined;
}

type Found = { uses: Array<Use>; changes: Array<Change>; targets: Set<Node> };

function collect(node: Node, at: At, found: Found): void {
  const { scope, around, branches, isLate } = at;
  const place = changeIn(node, at);

  if (place !== undefined) {
    const { binding } = place;

    found.targets.add(rootOf(place.node));
    found.changes.push({
      ...{ binding, node, branches },
      round: around.find((round) => holds(round.scope, binding))?.node,
    });
  }

  const binding = node.kind === "Path" ? find(scope, node.text) : undefined;

  if (binding !== undefined && !found.targets.has(node)) {
    found.uses.push({ binding, at: isLate ? Number.POSITIVE_INFINITY : node.lo, branches });
  }

  const inner = rounds.has(node.kind) ? [...around, { node, scope }] : around;

  for (const child of node.kids) {
    collect(
      child,
      {
        scope: scopeOf(node, child, scope),
        around: inner,
        branches: isBranch(node, child) ? new Map([...branches, [node, child]]) : branches,
        isDropped: dropsResult(node, child),
        isLate: isLate || (atTheEnd.has(node.kind) && child.role === "action"),
      },
      found,
    );
  }
}

const isAfter = ({ at }: Use, { node, round }: Change): boolean =>
  at >= node.hi || (round !== undefined && at >= round.lo && at < round.hi);

const canReach = (use: Use, { branches, round }: Change): boolean =>
  [...branches].every(([node, branch]) => {
    const other = use.branches.get(node);

    return (
      other === undefined ||
      other === branch ||
      (round !== undefined && node.lo >= round.lo && node.hi <= round.hi)
    );
  });

export const lostChange: Rule = {
  id: "lost-change",
  issue: undefined,
  check: (node, scope) => {
    if (node.kind !== "Fn" && node.kind !== "Test") {
      return [];
    }

    const found: Found = { uses: [], changes: [], targets: new Set() };

    collect(
      node,
      { scope, around: [], branches: new Map(), isLate: false, isDropped: false },
      found,
    );

    return found.changes
      .filter(
        (change) =>
          !found.uses.some(
            (use) =>
              use.binding === change.binding && isAfter(use, change) && canReach(use, change),
          ),
      )
      .map(({ binding: { name }, node: at }) => ({
        at,
        message: `\`${name}\` is a copy, and nobody uses it after this, so the change is lost. Store it where it belongs, as in \`all.insert(key, move ${name})\`, return it, or leave the change out.`,
      }));
  },
};
