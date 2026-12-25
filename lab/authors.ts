import type { Author, Sender } from "@sanguine.build/proto/v1";

/** Who acts on the board. */
export const person: Sender = { id: "ann" };
export const planner: Sender = { id: "planner", agent: { personId: person.id } };

export const isPlanner = ({ id }: Author): boolean => id === planner.id;
