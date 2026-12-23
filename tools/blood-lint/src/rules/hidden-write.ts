import { type Place, overlap, placeOf, placesIn, writesIn } from "../places.ts";
import type { Rule } from "../rule.ts";
import { type Scope, walk } from "../scope.ts";
import { kid, type Node } from "../tree.ts";
import { calledFunctions } from "../types.ts";

function isCall(node: Node, scope: Scope): boolean {
  return (
    (node.kind === "Call" || node.kind === "DotCall") &&
    calledFunctions(node, scope) !== "constructor"
  );
}

type Nested = { call: Node; places: Array<Place> };

function nestedIn(operand: Node, scope: Scope): Array<Nested> {
  const found: Array<Nested> = [];

  walk(operand, scope, (node, itsScope) => {
    if (isCall(node, itsScope)) {
      found.push({ call: node, places: placesIn(node, itsScope) });
    } else if (node.kind === "Assign") {
      const places = writesIn(node, itsScope).flatMap(({ place }) => place ?? []);

      found.push({ call: node, places });
    }
  });

  return found;
}

export const nestedAlias: Rule = {
  id: "nested-alias",
  issue: 917,
  check: (node, scope, { show }) => {
    if (!isCall(node, scope)) {
      return [];
    }

    const operands = node.kids.filter(({ role }) => role === "receiver" || role === "arg");

    for (const operand of operands) {
      const named = operands
        .filter((other) => other !== operand)
        .flatMap((other) => placesIn(other, scope));

      for (const { call, places } of nestedIn(operand, scope)) {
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

export const lostUpdate: Rule = {
  id: "lost-update",
  issue: 1215,
  check: (node, scope, { show }) => {
    const target = node.kind === "Assign" ? kid(node, "place") : undefined;
    const place = placeOf(target, scope);

    if (target === undefined || place === undefined) {
      return [];
    }

    const write = [target, ...node.kids.filter(({ role }) => role === "value")]
      .flatMap((side) => writesIn(side, scope))
      .find((other) => other.place !== undefined && overlap(place, other.place));

    return write === undefined
      ? []
      : [
          {
            at: node,
            message: `This assignment can also change \`${show(write.node)}\` on the way, and then one of the two changes is lost. Write \`let step = ...\` with the right side on its own line first, then assign \`step\`.`,
          },
        ];
  },
};
