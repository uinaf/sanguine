import type { Author } from "@sanguine.build/proto/v1";

/** Who acts on the board. Each work of the planner has the same run until #44 gives out numbers. */
export const person: Author = { id: "ann" };
export const planner: Author = { id: "planner", agent: { run: 1, personId: person.id } };

export const isPlanner = ({ id }: Author): boolean => id === planner.id;
