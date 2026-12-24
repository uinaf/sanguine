import {
  type Home,
  isKnown,
  type Knowledge,
  lookUp,
  readType,
  scalar,
  type Type,
  unknown,
  variantFields,
} from "./knowledge.ts";
import { copiesIn, isNamedCopy } from "./fresh.ts";
import { kid, kidsOf, type Node } from "./tree.ts";
import { elementType, typeOf } from "./types.ts";

/**
 * What a change to the name reaches. `own`: the value itself. `lent`: the value of someone else, on
 * purpose, with `mut`. `copy`: a copy of `copies`, although it reads like the original. `read`: a
 * parameter or a loop name that only lends the value. `is`: a copy from an `is` test.
 */
export type Origin = "own" | "lent" | "copy" | "read" | "is";

const givenBy = new Map<string, Origin>([
  ["mut", "lent"],
  ["view", "read"],
]);

/** The place that a copy came from. `steps` are the parts that later names took from it. */
export type Source = { node: Node; steps: Array<Node>; root: Binding | undefined };

export type Binding = {
  name: string;
  type: Type;
  origin: Origin;
  copies: Array<Source>;
  /** The value comes from a call that copies by its name, such as `.get_cloned(k)`. */
  isNamedCopy: boolean;
};

export type Place = { knowledge: Knowledge; home: Home; names: Names };

type Names = { binding: Binding; outer: Names } | undefined;

export type Scope = Place;

export type Visit = (node: Node, scope: Scope) => void;

export const emptyScope = (knowledge: Knowledge): Scope => ({
  knowledge,
  home: { namespace: "", owner: "", generics: new Set() },
  names: undefined,
});

export function find(scope: Scope, name: string): Binding | undefined {
  for (let here = scope.names; here !== undefined; here = here.outer) {
    if (here.binding.name === name) {
      return here.binding;
    }
  }

  return undefined;
}

export function holds(scope: Scope, binding: Binding): boolean {
  return find(scope, binding.name) === binding;
}

function bind(scope: Scope, bindings: Array<Binding>): Scope {
  let { names } = scope;

  for (const binding of bindings) {
    names = { binding, outer: names };
  }

  return { ...scope, names };
}

function typeFrom({ knowledge, home }: Scope, path: string): Type {
  const owner = path.slice(0, Math.max(path.lastIndexOf("."), 0));

  const [declared, ...others] = [path, owner]
    .flatMap((name) => lookUp(knowledge, home, name))
    .filter(({ kind }) => kind === "struct" || kind === "enum");

  return declared === undefined || others.length > 0
    ? unknown
    : { name: declared.name, args: declared.generics.map(() => unknown), view: false };
}

function variantOf(scope: Scope, given: Type, path: string): Map<string, Type> {
  const type = isKnown(given) ? given : typeFrom(scope, path);

  return isKnown(type)
    ? variantFields(scope.knowledge, type, path.slice(path.lastIndexOf(".") + 1))
    : new Map<string, Type>();
}

type Named = { name: string; type: Type };

function namesIn(pattern: Node, type: Type, scope: Scope): Array<Named> {
  switch (pattern.kind) {
    case "NamePattern":
      return pattern.text.includes(".") ? [] : [{ name: pattern.text, type }];
    case "VariantPattern": {
      const fields = variantOf(scope, type, pattern.text);
      const [only, ...others] = fields.values();

      return kidsOf(pattern, "field").flatMap((field, index) => {
        const inner = kid(field, "pattern");
        const alone = others.length === 0 && index === 0 ? only : undefined;

        return inner === undefined
          ? []
          : namesIn(inner, fields.get(field.text) ?? alone ?? unknown, scope);
      });
    }

    case "TuplePattern":
      return kidsOf(pattern, "item").flatMap((item, index) =>
        namesIn(item, (type.name === "(,)" ? type.args[index] : undefined) ?? unknown, scope),
      );
    default:
      return pattern.kids.flatMap((inner) =>
        namesIn(kid(inner, "pattern") ?? inner, inner.role === "item" ? type : unknown, scope),
      );
  }
}

function patternBindings(
  node: Node,
  type: Type,
  origin: Origin,
  scope: Scope,
  copies: Array<Source> = [],
  value?: Node,
): Array<Binding> {
  const isNamed = value !== undefined && isNamedCopy(value, scope);

  return kidsOf(node, "pattern").flatMap((pattern) =>
    namesIn(pattern, type, scope).map((named) => ({
      ...{ ...named, origin, copies },
      isNamedCopy: isNamed,
    })),
  );
}

function taken(value: Node | undefined, scope: Scope): boolean {
  return value !== undefined && copiesIn(value, scope).length === 0;
}

function testBindings(node: Node | undefined, scope: Scope): Array<Binding> {
  if (node === undefined || node.kind === "Closure" || node.kind === "Block") {
    return [];
  }

  if (node.kind !== "Is") {
    return node.kids.flatMap((child) => testBindings(child, scope));
  }

  const value = kid(node, "value");

  const origin = taken(value, scope) ? "own" : "is";

  return patternBindings(node, typeOf(value, scope), origin, scope, [], value);
}

function paramBindings(node: Node, scope: Scope): Array<Binding> {
  return kidsOf(node, "param").map((param) => ({
    name: param.text,
    type: readType(scope.knowledge, scope.home, kid(param, "type")),
    origin: givenBy.get(param.access) ?? "own",
    copies: [],
    isNamedCopy: false,
  }));
}

function loopBindings(node: Node, scope: Scope): Array<Binding> {
  const source = kid(node, "source");
  const written = kid(node, "type");
  const sourceType = typeOf(source, scope);

  const access = source?.kind === "Move" ? "move" : (source?.access ?? "view");

  const type = kid(node, "to") === undefined ? elementType(sourceType) : sourceType;

  return patternBindings(
    node,
    written === undefined ? type : readType(scope.knowledge, scope.home, written),
    givenBy.get(access) ?? "own",
    scope,
  );
}

function written(node: Node, scope: Scope): Type {
  const type = kid(node, "type");

  return type === undefined
    ? typeOf(kid(node, "value"), scope)
    : readType(scope.knowledge, scope.home, type);
}

function bindingsFor(node: Node, child: Node, scope: Scope): Array<Binding> {
  const value = kid(node, "value");

  switch (node.kind) {
    case "Fn":
    case "Test":
    case "Layer":
    case "Closure":
      return child.role === "param" ? [] : paramBindings(node, scope);
    case "Let": {
      if (child.role !== "body" || value === undefined) {
        return [];
      }

      const copies = copiesIn(value, scope);

      return [
        {
          name: node.text,
          type: written(node, scope),
          origin: copies.length === 0 ? "own" : "copy",
          copies,
          isNamedCopy: isNamedCopy(value, scope),
        },
      ];
    }

    case "LetPat": {
      if (child.role !== "body" || value === undefined) {
        return [];
      }

      const copies = copiesIn(value, scope);

      return patternBindings(
        node,
        written(node, scope),
        copies.length === 0 ? "own" : "copy",
        scope,
        copies,
        value,
      );
    }

    case "For":
    case "Comprehension":
      return child.role === "body" || child.role === "guard" ? loopBindings(node, scope) : [];
    case "Loop":
      return child.role === "body"
        ? kidsOf(node, "state").map((state) => {
            const start = kid(state, "value");
            const copies = start === undefined ? [] : copiesIn(start, scope);

            return {
              name: state.text,
              type: written(state, scope),
              origin: copies.length === 0 ? "own" : "copy",
              copies,
              isNamedCopy: start !== undefined && isNamedCopy(start, scope),
            };
          })
        : [];
    case "If":
      return child.role === "then" ? testBindings(kid(node, "condition"), scope) : [];
    case "While":
      return child.role === "body" ? testBindings(kid(node, "condition"), scope) : [];
    case "Binary":
      return child.role === "right" ? testBindings(kid(node, "left"), scope) : [];
    default:
      return [];
  }
}

function armBindings(match: Node, arm: Node, scope: Scope): Array<Binding> {
  const value = match.kind === "Match" ? kid(match, "value") : undefined;

  if (value === undefined) {
    return patternBindings(arm, unknown, "own", scope);
  }

  const copies = copiesIn(value, scope);
  const origin = copies.length === 0 ? "own" : "copy";

  return patternBindings(arm, typeOf(value, scope), origin, scope, copies, value);
}

export function scopeOf(node: Node, child: Node, scope: Scope): Scope {
  if (child.kind === "Arm") {
    return bind(scope, armBindings(node, child, scope));
  }

  if (node.kind === "Arm") {
    return child.role === "body" ? bind(scope, testBindings(kid(node, "guard"), scope)) : scope;
  }

  return bind(scope, bindingsFor(node, child, scope));
}

export function walk(node: Node, scope: Scope, visit: Visit): void {
  visit(node, scope);

  for (const child of node.kids) {
    walk(child, scopeOf(node, child, scope), visit);
  }
}

export { lookUp, scalar };
