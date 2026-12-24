import { methodCandidates, rootOf } from "./fresh.ts";
import { isBuiltInRead } from "./knowledge.ts";
import { type Binding, find, type Scope, walk } from "./scope.ts";
import { kid, type Node } from "./tree.ts";
import { calledFunctions, isStatic } from "./types.ts";

export type Place = { binding: Binding; steps: Array<string>; node: Node };

/** `node` is the changed expression and `place` its name, when it has one. */
export type Write = { node: Node; place: Place | undefined; scope: Scope; hidden: boolean };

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

export function placesIn(node: Node, scope: Scope): Array<Place> {
  const inner = new Set<Node>();
  const found: Array<Place> = [];

  walk(node, scope, (here, itsScope) => {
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

/** A method that the lint does not know can change its receiver. */
export function mayChangeReceiver(node: Node, scope: Scope): boolean {
  const { found } = methodCandidates(node, scope);

  return found.length === 0
    ? !isBuiltInRead(node.text)
    : found.some(({ params }) => params[0]?.access === "mut");
}

export function writesOf(node: Node, scope: Scope): Array<Write> {
  const write = (target: Node, hidden: boolean): Write => ({
    node: target,
    place: placeOf(target, scope),
    scope,
    hidden,
  });

  const written = node.kids
    .filter(({ access, role }) => (access === "mut" && role !== "param") || role === "place")
    .map((child) => write(child, false));

  const receiver = node.kind === "DotCall" ? kid(node, "receiver") : undefined;

  return receiver !== undefined && !isStatic(receiver, scope) && mayChangeReceiver(node, scope)
    ? [...written, write(receiver, true)]
    : written;
}

export function writesIn(node: Node, scope: Scope): Array<Write> {
  const found: Array<Write> = [];

  walk(node, scope, (here, itsScope) => {
    found.push(...writesOf(here, itsScope));
  });

  return found;
}

/** Whether a change to the result of this call can reach only a temporary view. */
export function returnsNew(node: Node, scope: Scope): boolean {
  const root = rootOf(node);
  const found = calledFunctions(root, scope);

  return found === "constructor" || (found.length > 0 && found.every(({ result }) => !result.view));
}
