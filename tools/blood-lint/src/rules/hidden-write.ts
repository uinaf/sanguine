import type { Knowledge } from "../knowledge.ts";
import { overlap, type Place, placesIn, samePlace, placeOf, writesIn } from "../places.ts";
import type { Rule } from "../rule.ts";
import { type Scope, walk } from "../scope.ts";
import { dottedName, kid, lastName, type Node, startsUpper } from "../tree.ts";

function isConstructor(node: Node): boolean {
  const callee = kid(node, "callee");

  if (node.kind === "DotCall") {
    return startsUpper(node.text);
  }

  return (
    callee?.kind === "ImplicitVariant" ||
    (callee !== undefined && startsUpper(lastName(dottedName(callee) ?? "")))
  );
}

function isCall(node: Node): boolean {
  return (node.kind === "Call" || node.kind === "DotCall") && !isConstructor(node);
}

type Nested = { call: Node; places: Array<Place> };

function nestedIn(knowledge: Knowledge, operand: Node, scope: Scope): Array<Nested> {
  const found: Array<Nested> = [];

  walk(knowledge, operand, scope, (node, itsScope) => {
    if (isCall(node)) {
      found.push({ call: node, places: placesIn(knowledge, node, itsScope) });
    } else if (node.kind === "Assign") {
      found.push({ call: node, places: writesIn(knowledge, node, itsScope) });
    }
  });

  return found;
}

export const nestedAlias: Rule = {
  id: "nested-alias",
  issue: 917,
  check: (node, scope, { knowledge, show }) => {
    if (!isCall(node)) {
      return [];
    }

    const operands = node.kids.filter(({ role }) => role === "receiver" || role === "arg");

    for (const operand of operands) {
      const named = operands
        .filter((other) => other !== operand)
        .flatMap((other) => placesIn(knowledge, other, scope));

      for (const { call, places } of nestedIn(knowledge, operand, scope)) {
        const twice = named.find((place) => places.some((inside) => overlap(place, inside)));

        if (twice !== undefined) {
          return [
            {
              at: node,
              message: `This call names \`${twice.binding.name}\` twice, once inside \`${show(call)}\`. The outer call can see the value after the inner one changed it. Write \`let inner = ${show(call)}\` on its own line first, then use \`inner\` here. If this call needs the old \`${twice.binding.name}\`, clone it before that line.`,
            },
          ];
        }
      }
    }

    return [];
  },
};

function firstOperand(node: Node): Node {
  const left = node.kind === "Binary" ? kid(node, "left") : undefined;

  return left === undefined ? node : firstOperand(left);
}

export const lostUpdate: Rule = {
  id: "lost-update",
  issue: 1215,
  check: (node, scope, { knowledge, show }) => {
    const value = kid(node, "value");
    const place = node.kind === "Assign" ? placeOf(kid(node, "place"), scope) : undefined;

    if (place === undefined || value?.kind !== "Binary") {
      return [];
    }

    const read = placeOf(firstOperand(value), scope);
    const write = writesIn(knowledge, value, scope).find((other) => overlap(place, other));

    if (read === undefined || !samePlace(place, read) || write === undefined) {
      return [];
    }

    return [
      {
        at: node,
        message: `The right side can change \`${show(write.node)}\`, and this assignment then overwrites that change. Write \`let step = ...\` with the right side on its own line first, then \`${show(place.node)} ${value.text}= step\`.`,
      },
    ];
  },
};
