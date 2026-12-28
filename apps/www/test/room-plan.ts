import { openRoom as open } from "../src/room/index.ts";

export { heart, wings } from "../src/art.ts";

export { openDrawing } from "../src/room/ink.ts";

export let entries: () => Promise<Array<Uint8Array>>;

export const openRoom: typeof open = async (definition, initialize) => {
  const room = await open(definition, initialize);
  entries = room.entries;

  return room;
};
