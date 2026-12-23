import type { Problem, Rule } from "../rule.ts";
import { dottedName, kid, kidsOf, type Node } from "../tree.ts";
import { isFloatLiteral } from "../types.ts";

const outside = "The core must give the same answer everywhere.";

const structures = new Map([
  ["Provide", "`provide`"],
  ["Service", "a service"],
  ["Layer", "a layer"],
  ["Bundle", "a bundle of layers"],
]);

const tasks = new Map([
  ["Scope", "`scope`"],
  ["Fork", "`fork`"],
  ["All", "`all`"],
  ["Race", "`race`"],
  ["WithTimeout", "`with_timeout`"],
]);

const shared = new Set(["Atomic", "Mutex", "Shared", "Channel", "Semaphore", "Barrier", "Latch"]);

const hostModules = /^std\.(?:sys|os|sync|tasks)(?:\.|$)/u;

const floatName = /(?:^|_)f(?:16|32|64)(?:$|_)/u;

function nameProblem(name: string): string | undefined {
  const parts = name.split(".");

  if (parts.some((part) => floatName.test(part))) {
    return `\`${name}\` is a float. ${outside} Use whole numbers, such as 1/64 pixel.`;
  }

  return hostModules.test(name) || parts.some((part) => shared.has(part))
    ? `\`${name}\` belongs to the host: capabilities, tasks and channels stay out of the core. ${outside} Take the value as an input instead.`
    : undefined;
}

function messageFor(node: Node): string | undefined {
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
      return isFloatLiteral(node.text)
        ? `\`${node.text}\` is a float. ${outside} Use whole numbers, such as 1/64 pixel.`
        : undefined;
    case "NamedType":
    case "SimdType":
      return nameProblem(node.text);
    case "Path":
    case "Pinned":
    case "Field":
      return nameProblem(dottedName(node) ?? node.text);
    case "DotCall":
      return nameProblem(node.text);
    default:
      return undefined;
  }
}

export const corePure: Rule = {
  id: "core-pure",
  issue: undefined,
  check: (node) => {
    const message = messageFor(node);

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
