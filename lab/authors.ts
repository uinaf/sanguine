import type { Author, Sender } from "@sanguine.build/proto/v1";

/** Who acts on the board. The planner works like a person until a client can start a run (#44). */
export const person: Sender = { id: "ann" };
export const planner: Sender = { id: "planner" };

export const isPlanner = ({ id }: Author): boolean => id === planner.id;
