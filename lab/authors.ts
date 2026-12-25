import type { Author } from "@sanguine.build/proto/v1";

/** Who acts on the board. #180 adds the run of the planner and the person behind it here. */
export const person = "ann";
export const planner = "planner";

export const isPlanner = ({ id }: Author): boolean => id === planner;
