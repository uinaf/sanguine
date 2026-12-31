/** The protocol that this client and room speak. */
export const protocol = 6;

/** Random bytes that a page names itself with in its hello (E7). */
export const pageBytes = 16;

/** How many edits of one connection the room decides before their answers are confirmed (W4). */
export const openEdits = 64;

/** As many more places as a page has for Stop and undo requests (W4). */
export const stopPlaces = 4;

/** More objects than the server gives to one connection (H1), so a page does not even ask. */
export const holdObjects = 100;
