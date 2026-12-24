import type { Change, Field } from "@sanguine.build/proto/v1";

import { type Kind, kinds, type Random } from "../workloads.ts";

export const pieceEdits = 64;

type Edit = {
  name: string;
  kind: Kind["name"];
  fields: number;
  changes: (random: Random, index: number) => Array<Change>;
};

export type Case = Edit & { objects: number; group: number };

const furtherFields = [
  ...["fontFamily", "fontSize", "fontWeight", "textAlign", "padding"],
  ...["opacity", "rotation", "zIndex", "borderWidth", "cornerRadius"],
].map((name, index) => ({ name, value: { kind: { case: "whole", value: index + 1 } } }) as const);

const addFields = ({ kind }: Change, more: ReadonlyArray<Field>): Change =>
  kind.case === "create"
    ? {
        kind: { ...kind, value: { ...kind.value, fields: [...more, ...kind.value.fields] } },
      }
    : { kind };

const named: Record<Kind["name"], Pick<Edit, "name" | "fields">> = {
  create: { name: "create with 6 fields", fields: 6 },
  move: { name: "move of 2 fields", fields: 2 },
  set: { name: "set of 1 field", fields: 1 },
  text: { name: "text of 40 words", fields: 1 },
  delete: { name: "delete with 6 fields", fields: 6 },
};

const edits: ReadonlyArray<Edit> = kinds.flatMap(({ name, changes }) => {
  const edit = { ...named[name], kind: name, changes };

  const wide: Edit = {
    ...{ name: "create with 16 fields", kind: name, fields: 16 },
    changes: (random, index) => changes(random, index).map((one) => addFields(one, furtherFields)),
  };

  return name === "create" ? [edit, wide] : [edit];
});

export const cases: ReadonlyArray<Case> = [400, 10_000].flatMap((objects) =>
  [1, pieceEdits].flatMap((group) =>
    edits.map((edit) => ({
      ...{ ...edit, objects, group },
      name: `${edit.name}, ${objects} objects, ${group === 1 ? "alone" : `group of ${group}`}`,
    })),
  ),
);
