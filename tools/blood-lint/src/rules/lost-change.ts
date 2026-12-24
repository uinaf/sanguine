import { rootOf } from "../fresh.ts";
import { hasView, isScalar } from "../knowledge.ts";
import { type Place, type Write, writesOf } from "../places.ts";
import type { Rule } from "../rule.ts";
import { type Binding, find, holds, type Scope, scopeOf } from "../scope.ts";
import type { Node } from "../tree.ts";
import { calledFunctions } from "../types.ts";

const rounds = new Set(["For", "While", "Loop", "Comprehension", "Closure"]);
const atTheEnd = new Set(["Defer", "Errdefer"]);

type Round = { node: Node; scope: Scope };

type Use = { binding: Binding; at: number };

type Change = { binding: Binding; node: Node; round: Node | undefined };

function onlyChanges(node: Node, { hidden }: Write, writes: number, scope: Scope): boolean {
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

      return result.name === "()" && !fails && access === "mut";
    })
  );
}

function changeIn(node: Node, scope: Scope): Place | undefined {
  const writes = writesOf(node, scope);
  const [write] = writes;
  const place = write?.place;

  return write !== undefined &&
    place !== undefined &&
    place.binding.origin === "own" &&
    place.binding.isNamedCopy &&
    !isScalar(place.binding.type) &&
    !hasView(place.binding.type) &&
    onlyChanges(node, write, writes.length, scope)
    ? place
    : undefined;
}

type Found = { uses: Array<Use>; changes: Array<Change>; targets: Set<Node> };

type At = { scope: Scope; around: ReadonlyArray<Round>; isLate: boolean };

function collect(node: Node, { scope, around, isLate }: At, found: Found): void {
  const place = changeIn(node, scope);

  if (place !== undefined) {
    const { binding } = place;

    found.targets.add(rootOf(place.node));
    found.changes.push({
      ...{ binding, node },
      round: around.find((round) => holds(round.scope, binding))?.node,
    });
  }

  const binding = node.kind === "Path" ? find(scope, node.text) : undefined;

  if (binding !== undefined && !found.targets.has(node)) {
    found.uses.push({ binding, at: isLate ? Number.POSITIVE_INFINITY : node.lo });
  }

  const inner = rounds.has(node.kind) ? [...around, { node, scope }] : around;

  for (const child of node.kids) {
    collect(
      child,
      {
        scope: scopeOf(node, child, scope),
        around: inner,
        isLate: isLate || (atTheEnd.has(node.kind) && child.role === "action"),
      },
      found,
    );
  }
}

const isAfter = ({ at }: Use, { node, round }: Change): boolean =>
  at >= node.hi || (round !== undefined && at >= round.lo && at < round.hi);

export const lostChange: Rule = {
  id: "lost-change",
  issue: undefined,
  check: (node, scope) => {
    if (node.kind !== "Fn" && node.kind !== "Test") {
      return [];
    }

    const found: Found = { uses: [], changes: [], targets: new Set() };

    collect(node, { scope, around: [], isLate: false }, found);

    return found.changes
      .filter(
        (change) =>
          !found.uses.some((use) => use.binding === change.binding && isAfter(use, change)),
      )
      .map(({ binding: { name }, node: at }) => ({
        at,
        message: `\`${name}\` is a copy, and nobody uses it after this, so the change is lost. Store it where it belongs, as in \`all.insert(key, move ${name})\`, return it, or leave the change out.`,
      }));
  },
};
