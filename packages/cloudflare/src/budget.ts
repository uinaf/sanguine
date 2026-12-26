/**
 * How many questions of a quiet page the host answers while earlier bytes still wait for that page. An
 * honest page asks again only after an answer. Without a limit, somebody who asks and never reads fills
 * the memory of the object.
 */
export const mostAnswersOnTheWay = 64;

/** How long an object may show its canvas after it proved that it is still the object (O2, O6). */
export const provenMs = 5000;

/**
 * H6. A later instance compares the time of day of its machine with that of an older one, so this is
 * more than a server with a steady clock needs. It is a guess, and #45 measures it.
 */
export const marginMs = 1000;
