import {
  type Declaration,
  type FunctionDeclaration,
  hasFloat,
  isBuiltInRead,
  isKnown,
  lookUp,
  readType,
} from "../knowledge.ts";
import type { Problem, Rule } from "../rule.ts";
import { find, type Scope } from "../scope.ts";
import { dottedName, kid, kidsOf, type Node } from "../tree.ts";
import { calledFunctions, isFloatLiteral, isStatic } from "../types.ts";

const outside = "The core must give the same answer everywhere.";
const wholeNumbers = `${outside} Use whole numbers, such as 1/64 pixel.`;

const structures = new Map([
  ["Provide", "`provide`"],
  ["Service", "a service"],
  ["Layer", "a layer"],
  ["LayerLet", "a layer"],
  ["Bundle", "a bundle of layers"],
]);

const tasks = new Map([
  ["Scope", "`scope`"],
  ["Fork", "`fork`"],
  ["All", "`all`"],
  ["Race", "`race`"],
  ["WithTimeout", "`with_timeout`"],
]);

const hostNames =
  /^std\.(?:(?:sys|os|sync|tasks|task|time|clock|rand|random|gen|env|fs|net|process|thread|perf|hot|rt)(?:\.|$)|(?:Atomic|Mutex|Shared|Channel|Sink|Semaphore|Barrier|Latch|Gen|Task)(?:\.|$))/u;

const hostMessage = (name: string): string =>
  `\`${name}\` belongs to the host: capabilities, tasks and channels stay out of the core. ${outside} Take the value as an input instead.`;

function typeProblem(node: Node, scope: Scope): string | undefined {
  const type = readType(scope.knowledge, scope.home, node);

  if (hasFloat(scope.knowledge, type)) {
    return `\`${node.text}\` is a float or holds one. ${wholeNumbers}`;
  }

  if (hostNames.test(type.name) || hostNames.test(`std.${node.text}`)) {
    return hostMessage(node.text);
  }

  return isKnown(type)
    ? undefined
    : `The lint cannot tell what \`${node.text}\` is, so it could be a float. ${type.why ?? ""} Use a type that a checked file or \`std\` declares.`;
}

function touchesFloat(declared: FunctionDeclaration, scope: Scope, isMethod: boolean): boolean {
  const [first, ...others] = declared.params;

  const types = [declared.result, ...(isMethod ? others : declared.params).map(({ type }) => type)];

  const receives = first !== undefined && hasFloat(scope.knowledge, first.type);

  return !(isMethod && receives) && types.some((type) => hasFloat(scope.knowledge, type));
}

function callProblem(node: Node, scope: Scope): string | undefined {
  const head = kid(node, node.kind === "Call" ? "callee" : "receiver");
  const found = calledFunctions(node, scope);

  if (head === undefined || found === "constructor") {
    return undefined;
  }

  const isMethod = !isStatic(head, scope);
  const written = isMethod ? node.text : `${dottedName(head) ?? ""}${node.text && `.${node.text}`}`;

  if (isMethod && (node.kind === "Call" || isBuiltInRead(node.text))) {
    return undefined;
  }

  if (found.length === 0) {
    return `No checked file declares \`${written}\`, so the lint cannot tell if it returns a float or asks the host. Use a function that a checked file or \`std\` declares.`;
  }

  if (!isMethod && found.some(({ name }) => hostNames.test(name))) {
    return hostMessage(written);
  }

  return found.some((declared) => touchesFloat(declared, scope, isMethod))
    ? `\`${written}\` takes or returns a float${isMethod && found.length > 1 ? ", or the lint cannot tell which one this is" : ""}. ${wholeNumbers}`
    : undefined;
}

const isHost = (declared: Declaration): boolean => hostNames.test(declared.name);

function valueProblem(node: Node, scope: Scope): string | undefined {
  const name = dottedName(node);

  if (name === undefined || find(scope, name.split(".")[0] ?? "") !== undefined) {
    return undefined;
  }

  const found = lookUp(scope.knowledge, scope.home, name);

  if (found.some(isHost)) {
    return hostMessage(name);
  }

  const float = found.some(
    (declared) =>
      ((declared.kind === "const" || declared.kind === "alias") &&
        hasFloat(scope.knowledge, declared.type())) ||
      (declared.kind === "function" && touchesFloat(declared, scope, false)) ||
      ((declared.kind === "struct" || declared.kind === "enum") &&
        hasFloat(scope.knowledge, { name: declared.name, args: [], view: false })),
  );

  return float ? `\`${name}\` is a float or holds one. ${wholeNumbers}` : undefined;
}

function messageFor(node: Node, scope: Scope): string | undefined {
  const structure = structures.get(node.kind);
  const task = tasks.get(node.kind);

  if (node.role === "needs") {
    return `The core cannot ask for \`needs { ${node.text} }\`. ${outside} Take the value as an input instead.`;
  }

  if (structure !== undefined) {
    return `The core cannot use ${structure}. ${outside} Do this in the host and pass the result in.`;
  }

  if (task !== undefined) {
    return `The core cannot start tasks with ${task}. ${outside} Run the steps one after the other.`;
  }

  switch (node.kind) {
    case "Lit":
      return isFloatLiteral(node.text) ? `\`${node.text}\` is a float. ${wholeNumbers}` : undefined;
    case "SimdType":
    case "NamedType":
      return ["trait", "bound"].includes(node.role) ? undefined : typeProblem(node, scope);
    case "Path":
    case "Pinned":
    case "Field":
      return valueProblem(node, scope);
    case "Call":
    case "DotCall":
      return callProblem(node, scope);
    default:
      return undefined;
  }
}

export const corePure: Rule = {
  id: "core-pure",
  issue: undefined,
  check: (node, scope) => {
    const message = messageFor(node, scope);

    return message === undefined ? [] : [{ at: node, message }];
  },
};

function isEmptyList(node: Node | undefined): boolean {
  return node?.kind === "List" && node.kids.length === 0;
}

function valueOf(construct: Node, name: string): Node | undefined {
  const field = kidsOf(construct, "field").find((candidate) => candidate.text === name);

  return field === undefined ? undefined : kid(field, "value");
}

export function checkCoreManifest(root: Node): Array<Problem> {
  const manifest = kid(root, "body") ?? root;
  const caps = valueOf(manifest, "caps");
  const deps = valueOf(manifest, "deps")?.kids ?? [];
  const problems: Array<Problem> = [];

  if (!isEmptyList(caps)) {
    problems.push({
      at: caps ?? manifest,
      message: `The core package must say \`caps: []\`. ${outside}`,
    });
  }

  for (const given of [
    valueOf(manifest, "test_caps"),
    ...deps.map((dep) => valueOf(dep, "caps")),
  ]) {
    if (given !== undefined && !isEmptyList(given)) {
      problems.push({
        at: given,
        message: `The core package cannot give or use capabilities. ${outside} Write \`[]\`.`,
      });
    }
  }

  return problems;
}

/** A host package gives symbols to a host. The core never does, so nobody can exempt it by mistake. */
export function isHostPackage(root: Node): boolean {
  return valueOf(kid(root, "body") ?? root, "ffi") !== undefined;
}
