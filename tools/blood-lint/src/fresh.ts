import { hasView, isBuiltInRead, isKnown, lookUp, methodsOf, type Type } from "./knowledge.ts";
import { find, holds, type Scope, scopeOf, type Source } from "./scope.ts";
import { dottedName, kid, kidsOf, type Node } from "./tree.ts";
import { calledFunctions, isStatic, typeOf } from "./types.ts";

export type Leaf = { node: Node; scope: Scope };

const bodies = new Map([
  ["Let", "body"],
  ["LetPat", "body"],
  ["Defer", "body"],
  ["Errdefer", "body"],
  ["Provide", "body"],
  ["Scope", "body"],
  ["Block", "tail"],
  ["Propagate", "operand"],
  ["TryResult", "operand"],
]);

const leaves = new Set(["Return", "Fail", "Break", "Continue"]);

const alwaysNew = new Set([
  "Move",
  "Lit",
  "Format",
  "Binary",
  "Unary",
  "Is",
  "Construct",
  "List",
  "Comprehension",
  "Repeat",
  "Tuple",
  "Closure",
  "ImplicitVariant",
  "Assign",
  "Assert",
  "While",
]);

const placeKinds = new Set(["Field", "Index", "ByteSlice"]);

function breaksIn(node: Node, scope: Scope): Array<Leaf> {
  return node.kids.flatMap((child) => {
    const inner = scopeOf(node, child, scope);

    if (child.kind === "Break") {
      return kidsOf(child, "value").flatMap((value) => resultsOf(value, inner));
    }

    return ["Loop", "For", "While", "Closure"].includes(child.kind) ? [] : breaksIn(child, inner);
  });
}

/** The expressions that can become the value of `node`, each with the names that it sees. */
export function resultsOf(node: Node, scope: Scope): Array<Leaf> {
  const into = (...roles: Array<string>): Array<Leaf> =>
    node.kids
      .filter(({ role }) => roles.includes(role))
      .flatMap((child) => resultsOf(child, scopeOf(node, child, scope)));

  const body = bodies.get(node.kind);

  if (body !== undefined) {
    return into(body);
  }

  if (leaves.has(node.kind)) {
    return [];
  }

  switch (node.kind) {
    case "If":
      return kid(node, "else") === undefined ? [] : into("then", "else");
    case "Match":
      return into("arm");
    case "Arm":
      return into("body");
    case "Try":
      return into("body", "arm");
    case "Default":
      return into("operand", "fallback");
    case "Loop":
      return [...breaksIn(node, scope), ...into("body")];
    case "For":
      return [...breaksIn(node, scope), ...into("else")];
    default:
      return [{ node, scope }];
  }
}

export function rootOf(node: Node): Node {
  const base = placeKinds.has(node.kind) ? kid(node, "base") : undefined;

  return base === undefined ? node : rootOf(base);
}

function isNewCall(node: Node, scope: Scope): boolean {
  if (node.kind === "DotCall" && (isBuiltInRead(node.text) || node.text === "to_vec")) {
    return true;
  }

  const found = calledFunctions(node, scope);

  if (found === "constructor") {
    return true;
  }

  if (found.length === 0 || found.some(({ result }) => hasView(result))) {
    return false;
  }

  const type = typeOf(node, scope);

  return isComplete(type)
    ? !hasView(type)
    : !found.some(({ result }) => isOpen(result)) ||
        node.kids
          .filter(({ role }) => role === "arg" || role === "receiver")
          .every((argument) => !canBeView(argument, scope));
}

const isOpen = (type: Type): boolean => type.name.startsWith("'") || type.args.some(isOpen);

const isComplete = (type: Type): boolean => isKnown(type) && type.args.every(isComplete);

function canBeView(argument: Node, scope: Scope): boolean {
  if (argument.kind === "Closure") {
    const body = kid(argument, "body");

    return body !== undefined && copiesIn(body, scopeOf(argument, body, scope)).length > 0;
  }

  return resultsOf(argument, scope).some(({ node, scope: inner }) => {
    const root = rootOf(node);

    if (root.kind === "Call" || root.kind === "DotCall") {
      return !isStatic(root, inner) && !isNewCall(root, inner);
    }

    return hasView(typeOf(node, inner)) || find(inner, root.text)?.origin === "copy";
  });
}

/** The places that Blood can copy into the result of `value` without a word. */
export function copiesIn(value: Node, scope: Scope): Array<Source> {
  return resultsOf(value, scope).flatMap((leaf) => {
    const node = (leaf.node.kind === "Move" ? kid(leaf.node, "value") : undefined) ?? leaf.node;
    const root = rootOf(node);
    const binding = root.kind === "Path" ? find(leaf.scope, root.text) : undefined;
    const itself = { node, steps: [], root: binding };

    if (binding?.origin === "copy") {
      return binding.copies.map((source) =>
        canName(source, leaf.scope)
          ? { ...source, steps: [...source.steps, { ...node, lo: root.hi }] }
          : itself,
      );
    }

    return isNew(leaf, scope) ? [] : [itself];
  });
}

/** Whether the words of the source still mean the same place here. */
export function canName({ root }: Source, scope: Scope): boolean {
  return root !== undefined && holds(scope, root);
}

const holders = new Set(["Tuple", "List", "Construct"]);
const partRoles = new Set(["item", "arg", "field", "update"]);

/** The same for a pattern: it also gives names to the parts of a new tuple or a new struct. */
export function copiesInParts(value: Node, scope: Scope): Array<Source> {
  const parts = resultsOf(value, scope).flatMap((leaf) => {
    const { node } = leaf;

    const isHolder =
      holders.has(node.kind) ||
      ((node.kind === "Call" || node.kind === "DotCall") &&
        calledFunctions(node, leaf.scope) === "constructor");

    return isHolder
      ? node.kids
          .filter(({ role }) => partRoles.has(role))
          .flatMap((part) =>
            copiesInParts(
              part.kind === "FieldValue" ? (kid(part, "value") ?? part) : part,
              leaf.scope,
            ),
          )
      : [];
  });

  return [...copiesIn(value, scope), ...parts];
}

function isNew({ node, scope }: Leaf, around: Scope): boolean {
  const root = rootOf(node);

  if (root.kind === "Call" || root.kind === "DotCall") {
    return isNewCall(root, scope);
  }

  if (root.kind !== "Path") {
    return alwaysNew.has(root.kind);
  }

  const binding = find(scope, root.text);

  if (binding === undefined) {
    const name = dottedName(node);

    return name !== undefined && isStaticName(name, scope);
  }

  return binding.origin === "own" && !holds(around, binding);
}

function isStaticName(name: string, scope: Scope): boolean {
  const owner = name.slice(0, Math.max(name.lastIndexOf("."), 0));

  return [name, owner].some((spelling) => lookUp(scope.knowledge, scope.home, spelling).length > 0);
}

export function methodCandidates(node: Node, scope: Scope): ReturnType<typeof methodsOf> {
  return methodsOf(scope.knowledge, node.text, typeOf(kid(node, "receiver"), scope));
}
