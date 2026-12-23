import { type Knowledge, learn } from "./knowledge.ts";
import type { Parser } from "./parser.ts";
import type { Problem, Rule } from "./rule.ts";
import { checkCoreManifest, corePure } from "./rules/core-pure.ts";
import { coreOnly, everywhere } from "./rules/index.ts";
import { walk } from "./scope.ts";
import type { Node } from "./tree.ts";

export type Source = {
  path: string;
  bytes: Uint8Array;
  kind: "source" | "manifest";
  core: boolean;
};

export type Finding = { path: string; line: number; column: number; rule: string; message: string };

export type Unreadable = { path: string; line: number; column: number; reason: string };

export type Report = { findings: Array<Finding>; unreadable: Array<Unreadable> };

const longestQuote = 48;

function position(bytes: Uint8Array, offset: number): { line: number; column: number } {
  const lines = new TextDecoder().decode(bytes.subarray(0, offset)).split("\n");

  return { line: lines.length, column: (lines.at(-1) ?? "").length + 1 };
}

function quote(bytes: Uint8Array, node: Node): string {
  const text = new TextDecoder()
    .decode(bytes.subarray(node.lo, node.hi))
    .replaceAll(/\s+/gu, " ")
    .trim();

  return text.length > longestQuote ? `${text.slice(0, longestQuote)}...` : text;
}

function checkSource(source: Source, root: Node, knowledge: Knowledge): Array<Finding> {
  const found = new Map<string, Finding>();
  const context = { knowledge, show: (node: Node) => quote(source.bytes, node) };

  const report = (rule: Rule, { at, message }: Problem): void => {
    const finding = {
      path: source.path,
      ...position(source.bytes, at.lo),
      rule: rule.id,
      message:
        rule.issue === undefined
          ? message
          : `${message} See https://github.com/anomalyco/blood/issues/${rule.issue}`,
    };

    found.set(`${finding.line}:${finding.column}:${rule.id}`, finding);
  };

  if (source.kind === "manifest") {
    if (source.core) {
      for (const problem of checkCoreManifest(root)) {
        report(corePure, problem);
      }
    }
  } else {
    const rules = source.core ? [...everywhere, ...coreOnly] : everywhere;

    walk(knowledge, root, undefined, (node, scope) => {
      for (const rule of rules) {
        for (const problem of rule.check(node, scope, context)) {
          report(rule, problem);
        }
      }
    });
  }

  return [...found.values()].toSorted((a, b) => a.line - b.line || a.column - b.column);
}

export function lint(parser: Parser, std: Array<Node>, sources: Array<Source>): Report {
  const unreadable: Array<Unreadable> = [];
  const trees: Array<{ source: Source; root: Node }> = [];

  for (const source of sources) {
    const parsed = parser[source.kind](source.bytes);

    if (parsed.tag === "tree") {
      trees.push({ source, root: parsed.root });
    } else {
      unreadable.push({
        path: source.path,
        ...position(source.bytes, parsed.at),
        reason: parsed.reason,
      });
    }
  }

  const knowledge = learn([
    ...std,
    ...trees.filter(({ source }) => source.kind === "source").map(({ root }) => root),
  ]);

  return {
    findings: trees.flatMap(({ source, root }) => checkSource(source, root, knowledge)),
    unreadable,
  };
}
