import { kid, kidsOf, type Node } from "./tree.ts";
import { type Knowledge, readType, type Type } from "./knowledge.ts";
import { elementType, typeOf } from "./types.ts";

export type Binding = {
  name: string;
  type: Type | undefined;
  origin: "read" | "mut" | "own" | "is";
  copyOf: Node | undefined;
};

export type Scope = { binding: Binding; outer: Scope } | undefined;

export type Visit = (node: Node, scope: Scope) => void;

export function find(scope: Scope, name: string): Binding | undefined {
  for (let here = scope; here !== undefined; here = here.outer) {
    if (here.binding.name === name) {
      return here.binding;
    }
  }

  return undefined;
}

function bind(scope: Scope, bindings: Array<Binding>): Scope {
  let inner = scope;

  for (const binding of bindings) {
    inner = { binding, outer: inner };
  }

  return inner;
}

export function rootOf(node: Node): Node | undefined {
  if (node.kind === "Path") {
    return node;
  }

  const base = ["Field", "Index", "ByteSlice"].includes(node.kind) ? kid(node, "base") : undefined;

  return base === undefined ? undefined : rootOf(base);
}

function patternNames(pattern: Node): Array<string> {
  const own =
    pattern.kind === "NamePattern" && /^[a-z_][A-Za-z0-9_]*$/u.test(pattern.text)
      ? [pattern.text]
      : [];

  return [...own, ...pattern.kids.flatMap(patternNames)];
}

function patternBindings(
  node: Node,
  origin: Binding["origin"],
  type?: Type,
  copyOf?: Node,
): Array<Binding> {
  return kidsOf(node, "pattern").flatMap((pattern) =>
    patternNames(pattern).map((name) => ({
      name,
      type: pattern.kind === "NamePattern" ? type : undefined,
      origin,
      copyOf,
    })),
  );
}

function testBindings(node: Node | undefined): Array<Binding> {
  if (node === undefined || node.kind === "Closure" || node.kind === "Block") {
    return [];
  }

  return node.kind === "Is" ? patternBindings(node, "is") : node.kids.flatMap(testBindings);
}

const paramOrigin = new Map<string, Binding["origin"]>([
  ["mut", "mut"],
  ["move", "own"],
]);

function paramBindings(node: Node): Array<Binding> {
  return kidsOf(node, "param").map((param) => ({
    name: param.text,
    type: readType(kid(param, "type")),
    origin: paramOrigin.get(param.access) ?? "read",
    copyOf: undefined,
  }));
}

const resultRoles = new Map([
  ["Block", ["tail"]],
  ["Let", ["body"]],
  ["LetPat", ["body"]],
  ["Defer", ["body"]],
  ["If", ["then", "else"]],
  ["Match", ["arm"]],
  ["Try", ["body", "arm"]],
  ["Arm", ["body"]],
  ["Default", ["operand", "fallback"]],
]);

function results(node: Node): Array<Node> {
  const roles = resultRoles.get(node.kind);

  return roles === undefined
    ? [node]
    : node.kids.filter((child) => roles.includes(child.role)).flatMap(results);
}

function hasIndex(node: Node): boolean {
  const base = kid(node, "base");

  return node.kind === "Index" || (base !== undefined && hasIndex(base));
}

function hiddenCopy(value: Node, scope: Scope, always: boolean): Node | undefined {
  return results(value).find((result) => {
    const root = rootOf(result);
    const origin = root === undefined ? undefined : find(scope, root.text)?.origin;

    return (
      origin === "mut" ||
      (origin === "own" && (always || hasIndex(result) || resultRoles.has(value.kind)))
    );
  });
}

function loopBindings(knowledge: Knowledge, node: Node, scope: Scope): Array<Binding> {
  const source = kid(node, "source");
  const written = readType(kid(node, "type"));
  const type =
    kid(node, "to") === undefined
      ? elementType(typeOf(knowledge, source, scope))
      : { name: "integer", args: [] };

  return patternBindings(node, source?.access === "mut" ? "mut" : "read", written ?? type);
}

function bindingsFor(knowledge: Knowledge, node: Node, child: Node, scope: Scope): Array<Binding> {
  const value = kid(node, "value");

  switch (node.kind) {
    case "Fn":
    case "Test":
    case "Layer":
    case "Closure":
      return paramBindings(node);
    case "Let":
      return child.role === "body" && value !== undefined
        ? [
            {
              name: node.text,
              type: readType(kid(node, "type")) ?? typeOf(knowledge, value, scope),
              origin: "own",
              copyOf: hiddenCopy(value, scope, false),
            },
          ]
        : [];
    case "LetPat":
      return child.role === "body" && value !== undefined
        ? patternBindings(node, "own", undefined, hiddenCopy(value, scope, true))
        : [];
    case "For":
    case "Comprehension":
      return child.role === "body" || child.role === "guard"
        ? loopBindings(knowledge, node, scope)
        : [];
    case "Arm":
      return child.role === "pattern" ? [] : patternBindings(node, "read");
    case "Loop":
      return child.role === "body"
        ? kidsOf(node, "state").map((state) => ({
            name: state.text,
            type: readType(kid(state, "type")) ?? typeOf(knowledge, kid(state, "value"), scope),
            origin: "own",
            copyOf: undefined,
          }))
        : [];
    case "If":
      return child.role === "then" ? testBindings(kid(node, "condition")) : [];
    case "While":
      return child.role === "body" ? testBindings(kid(node, "condition")) : [];
    case "Binary":
      return child.role === "right" ? testBindings(kid(node, "left")) : [];
    default:
      return [];
  }
}

export function scopeOf(knowledge: Knowledge, node: Node, child: Node, scope: Scope): Scope {
  return bind(scope, bindingsFor(knowledge, node, child, scope));
}

export function walk(knowledge: Knowledge, node: Node, scope: Scope, visit: Visit): void {
  visit(node, scope);

  for (const child of node.kids) {
    walk(knowledge, child, scopeOf(knowledge, node, child, scope), visit);
  }
}
