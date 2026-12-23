import { type Knowledge, mayWrite } from "./knowledge.ts";
import { type Binding, find, type Scope, walk } from "./scope.ts";
import { kid, type Node } from "./tree.ts";
import { typeOf } from "./types.ts";

export type Place = { binding: Binding; steps: Array<string>; node: Node };

export function placeOf(node: Node | undefined, scope: Scope): Place | undefined {
  if (node?.kind === "Path") {
    const binding = find(scope, node.text);

    return binding === undefined ? undefined : { binding, steps: [], node };
  }

  if (node?.kind !== "Field" && node?.kind !== "Index" && node?.kind !== "ByteSlice") {
    return undefined;
  }

  const base = placeOf(kid(node, "base"), scope);
  const step = node.kind === "Field" ? node.text : "[]";

  return base === undefined ? undefined : { ...base, steps: [...base.steps, step], node };
}

export function overlap(left: Place, right: Place): boolean {
  const shared = Math.min(left.steps.length, right.steps.length);

  return (
    left.binding === right.binding &&
    left.steps.slice(0, shared).every((step, index) => step === right.steps[index])
  );
}

export function samePlace(left: Place, right: Place): boolean {
  return left.steps.length === right.steps.length && overlap(left, right);
}

export function placesIn(knowledge: Knowledge, node: Node, scope: Scope): Array<Place> {
  const inner = new Set<Node>();
  const found: Array<Place> = [];

  walk(knowledge, node, scope, (here, itsScope) => {
    const place = placeOf(here, itsScope);

    if (place === undefined) {
      return;
    }

    if (!inner.has(here)) {
      found.push(place);
    }

    const base = kid(here, "base");

    if (base !== undefined) {
      inner.add(base);
    }
  });

  return found;
}

export function writesOf(knowledge: Knowledge, node: Node, scope: Scope): Array<Place> {
  const written = node.kids.filter((child) => child.access === "mut");

  if (node.kind === "Assign") {
    written.push(...node.kids.filter((child) => child.role === "place"));
  }

  if (node.kind === "DotCall") {
    const receiver = kid(node, "receiver");

    if (
      receiver !== undefined &&
      mayWrite(knowledge, node.text, typeOf(knowledge, receiver, scope))
    ) {
      written.push(receiver);
    }
  }

  return written.flatMap((child) => placeOf(child, scope) ?? []);
}

export function writesIn(knowledge: Knowledge, node: Node, scope: Scope): Array<Place> {
  const found: Array<Place> = [];

  walk(knowledge, node, scope, (here, itsScope) => {
    if (here.kind !== "Fn" && here.kind !== "Closure" && here.kind !== "Sig") {
      found.push(...writesOf(knowledge, here, itsScope));
    }
  });

  return found;
}
