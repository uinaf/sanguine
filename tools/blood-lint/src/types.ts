import { fieldType, type Knowledge, readType, returnType, type Type } from "./knowledge.ts";
import { find, type Scope } from "./scope.ts";
import { dottedName, kid, kidsOf, lastName, type Node, startsUpper } from "./tree.ts";

const named = (name: string): Type => ({ name, args: [] });

const comparisons = new Set(["==", "!=", "<", "<=", ">", ">=", "&&", "||"]);

export function elementType(type: Type | undefined): Type | undefined {
  return type?.name === "Vec" || type?.name === "[]" ? type.args[0] : undefined;
}

export function isFloatLiteral(text: string): boolean {
  return /^-?[0-9][0-9_]*(?:\.[0-9]|[eE][-+]?[0-9]|_?f(?:16|32|64)$)/u.test(text);
}

function literalType(text: string): Type {
  if (text === "true" || text === "false") {
    return named("bool");
  }

  if (/^-?[0-9]/u.test(text)) {
    const suffix = /[ui](?:8|16|32|64)$/u.exec(text)?.[0];

    return named(isFloatLiteral(text) ? "f64" : (suffix ?? "integer"));
  }

  return named(text.startsWith("'") ? "integer" : "str");
}

function constructedType(knowledge: Knowledge, head: Node): Type | undefined {
  const parts = (dottedName(head) ?? "").split(".");

  const name = [parts.at(-1), parts.at(-2)].find(
    (part) => part !== undefined && knowledge.types.has(part),
  );

  return name === undefined
    ? undefined
    : { name, args: kidsOf(head, "type_arg").flatMap((node) => readType(node) ?? []) };
}

function methodType(knowledge: Knowledge, node: Node, scope: Scope): Type | undefined {
  const receiver = kid(node, "receiver");
  const receiverType = typeOf(knowledge, receiver, scope);

  if (node.text === "clone") {
    return receiverType;
  }

  const owner = receiverType?.name ?? lastName(dottedName(receiver ?? node) ?? "");
  const written = kidsOf(node, "type_arg").flatMap((type) => readType(type) ?? []);

  if (written.length > 0 && startsUpper(owner)) {
    return { name: owner, args: written };
  }

  return returnType(knowledge, node.text, owner);
}

export function typeOf(
  knowledge: Knowledge,
  node: Node | undefined,
  scope: Scope,
): Type | undefined {
  if (node === undefined) {
    return undefined;
  }

  const of = (role: string): Type | undefined => typeOf(knowledge, kid(node, role), scope);

  switch (node.kind) {
    case "Path":
      return find(scope, node.text)?.type;
    case "Field":
      return fieldType(knowledge, of("base"), node.text);
    case "Index":
      return elementType(of("base"));
    case "ByteSlice":
      return of("base");
    case "Lit":
      return literalType(node.text);
    case "Format":
      return named("str");
    case "Is":
      return named("bool");
    case "Binary":
      return comparisons.has(node.text) ? named("bool") : (of("left") ?? of("right"));
    case "Unary":
    case "Propagate":
      return of("operand");
    case "Move":
      return of("value");
    case "If":
      return of("then");
    case "Block":
      return of("tail");
    case "Construct": {
      const head = kid(node, "head");

      return head === undefined ? undefined : constructedType(knowledge, head);
    }

    case "Call": {
      const name = dottedName(kid(node, "callee") ?? node);

      return name === undefined || find(scope, name) !== undefined
        ? undefined
        : returnType(knowledge, name, "");
    }

    case "DotCall":
      return methodType(knowledge, node, scope);
    default:
      return undefined;
  }
}
