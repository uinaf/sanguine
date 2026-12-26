import { encodeEdit, encodeEditContent } from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";
import { as } from "../src/fixed-types.ts";
import { idLimit, lastNumber, valueLimit } from "../src/messages.ts";
import { drag, farPoint, longestKey, move, remove, reorder } from "../src/placing.ts";
import { ann, set, Story, textOf, whole } from "../src/story.ts";

const id = "i".repeat(idLimit);
const parent = "p".repeat(idLimit);
const hex = Buffer.from(longestKey).toString("hex");
const number = whole(lastNumber);
const point = (name: string) => drag(name, parent, farPoint.x, farPoint.y);

const rows = [
  ["field", set(id, id, number), 2728, 276 + 2728 * 226],
  ["short field", set("i", "x", number), 4060, 276 + 4060 * 98],
  ["text", set(id, id, textOf("x".repeat(valueLimit))), 15, 986_721],
  ["point", point(id), 3273, 762_885],
  ["short id", point("i"), 4076, 693_196],
  ["order", reorder(id, parent, hex), 1818, 511_134],
  ["move", move(id, parent, "q".repeat(idLimit), { hex, point: farPoint }), 1259, 463_588],
  ["delete", remove(id, parent), 1815, 390_501],
] as const;

test.for(rows)(
  "the entry change count fits in an edit with the longest type: %s",
  ([, change, count, bytes]) => {
    const typed = { ...as(id, change), seenUpTo: lastNumber };

    const { edit } = new Story().with(ann, {
      clientId: id,
      number: lastNumber,
      run: lastNumber,
      countsIn: id,
      changes: Array.from({ length: count }, () => typed),
    });

    const wire = encodeEdit(edit);
    const content = encodeEditContent(edit);
    expect(wire.ok ? wire.bytes.length : wire.refusal.reason).toBe(bytes);
    expect(content.ok).toBe(true);
  },
);
