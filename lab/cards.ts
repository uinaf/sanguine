import type { Picture } from "@sanguine.build/client";
import type { Change, Field, StoredField } from "@sanguine.build/proto/v1";

import { isPlanner } from "./authors.ts";

export const firstWeek = 10;
export const lastWeek = 52;

const titles = [
  ...["Choose the date", "Ask the neighbours", "Write to the town", "Draw the street plan"],
  ...["Find a stage", "Book the band", "Book the choir", "Invite the school"],
  ...["Rent 60 tables", "Rent 240 chairs", "Borrow the tents", "Count the plugs"],
  ...["Order the lights", "Rent a generator", "Plan the parking", "Close the street"],
  ...["Find ten helpers", "Name the helpers' lead", "Ask the fire brigade", "Book first aid"],
  ...["Set the budget", "Ask for donations", "Open a cash box", "Insure the day"],
  ...["Design the poster", "Print the poster", "Hang the poster", "Tell the newspaper"],
  ...["Plan the menu", "Find three bakers", "Order the bread", "Order the drinks"],
  ...["Borrow the grill", "Buy the cups", "Plan the games", "Buy the prizes"],
  ...["Order the bins", "Write the rain plan", "Clean the street", "Thank everybody"],
];

/**
 * `isPlanned` says that the planner was the last one to set the week. While any card has it, nobody
 * can ask the planner again. #44 replaces that: then the log says whether a run is still open.
 */
export type Card = { id: string; title: string; week: number; isPlanned: boolean };

const find = <F extends Field | StoredField>(fields: ReadonlyArray<F>, name: string) =>
  fields.find((field) => field.name === name);

export function cardsIn({ objects }: Pick<Picture, "objects">): Array<Card> {
  return [...objects.values()]
    .flatMap(({ id, fields }): Array<Card> => {
      const [title, week] = [find(fields, "title"), find(fields, "week")];

      return title?.value.kind.case === "text" && week?.value.kind.case === "whole"
        ? [
            {
              ...{ id, title: title.value.kind.value, week: week.value.kind.value },
              isPlanned: isPlanner(week.writer),
            },
          ]
        : [];
    })
    .toSorted((one, other) => (one.id < other.id ? -1 : 1));
}

export const setWeek = (objectId: string, value: number): Change => ({
  seenUpTo: 0,
  kind: {
    case: "setField",
    value: { objectId, field: { name: "week", value: { kind: { case: "whole", value } } } },
  },
});

export const newCards = (): Array<Change> =>
  titles.map((title, index) => ({
    seenUpTo: 0,
    kind: {
      case: "create",
      value: {
        objectId: `card-${String(index + 1).padStart(2, "0")}`,
        type: "card",
        ...{ place: { parentId: "", order: Uint8Array.of(128) }, point: { x: 0, y: 0 } },
        fields: [
          { name: "title", value: { kind: { case: "text", value: title } } },
          { name: "week", value: { kind: { case: "whole", value: firstWeek } } },
        ],
      },
    },
  }));

/** The weeks that a change sets, by card. */
export const weeksIn = (changes: ReadonlyArray<Change>): Array<[id: string, week: number]> =>
  changes.flatMap(({ kind }) =>
    kind.case === "setField" && kind.value.field.value.kind.case === "whole"
      ? [[kind.value.objectId, kind.value.field.value.kind.value]]
      : [],
  );
