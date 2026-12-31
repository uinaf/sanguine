export const coordinateSchema = { type: "integer", minimum: -64, maximum: 64 } as const;

/** Numbers in one stroke: two to twenty-four points, each an x and a y. */
export const strokeNumbers = { min: 4, max: 48 } as const;

/** Characters in the notes that the model writes for itself. */
export const noteLength = { plan: 600, part: 60 } as const;

/**
 * Model steps in one drawing. OpenCode runs no tools on the last one. With one call per reply, the
 * others are enough for `observe`, nine strokes and `finish`. The room owns the number of strokes.
 */
export const drawingSteps = 12;
