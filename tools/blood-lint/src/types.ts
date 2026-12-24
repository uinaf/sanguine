import { resultsOf } from "./fresh.ts";
import {
  fieldType,
  type FunctionDeclaration,
  isComplete,
  isKnown,
  lookUp,
  methodsOf,
  readType,
  resultType,
  scalar,
  type Type,
  unknown,
} from "./knowledge.ts";
import { find, type Scope } from "./scope.ts";
import { dottedName, kid, kidsOf, type Node } from "./tree.ts";

const comparisons = new Set(["==", "!=", "<", "<=", ">", ">=", "&&", "||"]);

const lists = new Set(["std.Vec", "[]", "[?]"]);

export function elementType(type: Type): Type {
  return (lists.has(type.name) ? type.args[0] : undefined) ?? unknown;
}

export function isFloatLiteral(text: string): boolean {
  return /^-?[0-9][0-9_]*(?:\.[0-9]|[eE][-+]?[0-9]|_?f(?:16|32|64)$)/u.test(text);
}

function literalType(text: string): Type {
  if (text === "true" || text === "false") {
    return scalar("bool");
  }

  if (/^-?[0-9]/u.test(text)) {
    return isFloatLiteral(text)
      ? scalar("f64")
      : scalar(/[ui](?:8|16|32|64)$/u.exec(text)?.[0] ?? "integer");
  }

  return text.startsWith("'") ? scalar("integer") : scalar("str");
}

/** Whether a dotted name is the path of a declaration, and not a local name or a constant. */
export function isStatic(node: Node, scope: Scope): boolean {
  const name = dottedName(node);

  return (
    name !== undefined &&
    find(scope, name.split(".")[0] ?? "") === undefined &&
    !lookUp(scope.knowledge, scope.home, name).some(({ kind }) => kind === "const")
  );
}

/** The functions that a call can mean. Empty when the lint knows none. */
export function calledFunctions(
  node: Node,
  scope: Scope,
): Array<FunctionDeclaration> | "constructor" {
  const receiver = kid(node, "receiver");
  const callee = kid(node, "callee");

  if (callee?.kind === "ImplicitVariant") {
    return "constructor";
  }

  const head = receiver ?? callee;

  if (head === undefined) {
    return [];
  }

  if (!isStatic(head, scope)) {
    return node.kind === "DotCall"
      ? methodsOf(scope.knowledge, node.text, typeOf(receiver, scope)).found
      : [];
  }

  const written = dottedName(head) ?? "";
  const name = node.kind === "DotCall" ? `${written}.${node.text}` : written;
  const found = lookUp(scope.knowledge, scope.home, name);

  if (found.length > 0) {
    return found.flatMap((declared) => (declared.kind === "function" ? [declared] : []));
  }

  return enumOf(name, scope) === undefined ? [] : "constructor";
}

function enumOf(name: string, scope: Scope): Type | undefined {
  const cut = name.lastIndexOf(".");
  const owners = cut < 0 ? [] : lookUp(scope.knowledge, scope.home, name.slice(0, cut));
  const [owner] = owners;

  const isVariant = owners.every(
    (declared) => declared.kind === "enum" && declared.variants.has(name.slice(cut + 1)),
  );

  if (owner === undefined || !isVariant) {
    return undefined;
  }

  return owners.length === 1
    ? { name: owner.name, args: owner.generics.map(() => unknown), view: false }
    : unknown;
}

function callType(node: Node, scope: Scope): Type {
  const receiver = kid(node, "receiver");

  if (node.kind === "DotCall" && ["clone", "copy", "to_owned"].includes(node.text)) {
    return { ...typeOf(receiver, scope), view: false };
  }

  const found = calledFunctions(node, scope);

  if (found === "constructor") {
    const head = receiver ?? kid(node, "callee");
    const written = head === undefined ? undefined : dottedName(head);

    return written === undefined
      ? unknown
      : (enumOf(node.kind === "DotCall" ? `${written}.${node.text}` : written, scope) ?? unknown);
  }

  const [only, ...others] = found;

  if (only === undefined || others.length > 0) {
    return unknown;
  }

  const isMethod = receiver !== undefined && !isStatic(receiver, scope);

  if (isMethod && !methodsOf(scope.knowledge, node.text, typeOf(receiver, scope)).sure) {
    return unknown;
  }

  const given = [...(isMethod ? [receiver] : []), ...kidsOf(node, "arg")];

  return resultType(
    only,
    given.map((argument) => typeOf(argument, scope)),
    kidsOf(node, "type_arg").map((type) => readType(scope.knowledge, scope.home, type)),
  );
}

function propagatedType(node: Node, scope: Scope): Type {
  const operand = kid(node, "operand");
  const type = typeOf(operand, scope);
  const isCall = operand?.kind === "Call" || operand?.kind === "DotCall";
  const found = isCall && operand !== undefined ? calledFunctions(operand, scope) : [];
  const fails = found !== "constructor" && found.some((declared) => declared.fails);
  const opens = type.name === "std.Option" || type.name === "std.Result";

  if (fails) {
    return opens ? unknown : type;
  }

  return opens ? (type.args[0] ?? unknown) : unknown;
}

/** The type of an expression when the lint is sure, and `?` when it is not. */
export function typeOf(node: Node | undefined, scope: Scope): Type {
  if (node === undefined) {
    return unknown;
  }

  const of = (role: string): Type => typeOf(kid(node, role), scope);

  switch (node.kind) {
    case "Path":
    case "Field": {
      const name = dottedName(node);

      if (name !== undefined && find(scope, name.split(".")[0] ?? "") === undefined) {
        const [declared, ...others] = lookUp(scope.knowledge, scope.home, name);

        if (declared?.kind === "const" && others.length === 0) {
          return declared.type();
        }
      }

      return node.kind === "Path"
        ? (find(scope, node.text)?.type ?? unknown)
        : fieldType(scope.knowledge, of("base"), node.text);
    }

    case "Index":
      return elementType(of("base"));
    case "ByteSlice": {
      const base = of("base");

      return base.name === "str" ? base : { name: "[]", args: [elementType(base)], view: true };
    }

    case "Lit":
      return literalType(node.text);
    case "Format":
      return scalar("str");
    case "Is":
      return scalar("bool");
    case "Binary": {
      if (comparisons.has(node.text)) {
        return scalar("bool");
      }

      const left = of("left");

      return isKnown(left) && left.name !== "integer" ? left : of("right");
    }

    case "Unary":
      return of("operand");
    case "Move":
      return of("value");
    case "Propagate":
      return propagatedType(node, scope);
    case "Construct": {
      const head = kid(node, "head");
      const name = head === undefined ? undefined : dottedName(head);
      const found = name === undefined ? [] : lookUp(scope.knowledge, scope.home, name);
      const [declared] = found;

      if (declared?.kind !== "struct" || found.length > 1) {
        return unknown;
      }

      const args = head === undefined ? [] : kidsOf(head, "type_arg");

      return {
        name: declared.name,
        args: declared.generics.map((_, index) =>
          readType(scope.knowledge, scope.home, args[index]),
        ),
        view: false,
      };
    }

    case "Tuple":
      return {
        name: "(,)",
        args: kidsOf(node, "item").map((item) => typeOf(item, scope)),
        view: false,
      };
    case "List": {
      const items = kidsOf(node, "item").map((item) => typeOf(item, scope));

      return { name: "[?]", args: [items.find(isComplete) ?? unknown], view: false };
    }

    case "Default": {
      const fallback = of("fallback");
      const operand = of("operand");

      return isKnown(fallback)
        ? fallback
        : operand.name === "std.Option"
          ? (operand.args[0] ?? unknown)
          : unknown;
    }

    case "Call":
    case "DotCall":
      return callType(node, scope);
    default: {
      const results = resultsOf(node, scope).filter((leaf) => leaf.node !== node);
      const types = results.map((leaf) => typeOf(leaf.node, leaf.scope)).filter(isKnown);

      return types.find(({ name }) => name !== "integer") ?? types[0] ?? unknown;
    }
  }
}
