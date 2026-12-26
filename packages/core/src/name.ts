import type { EditContent } from "@sanguine.build/proto/v1";

type Name = Pick<EditContent, "madeIn" | "madeAt" | "random">;

/** The name of an edit that nobody sends, to measure one. No other name takes more bytes. */
export const largestName: Name = {
  ...{ madeIn: "h".repeat(64), madeAt: 2 ** 48 - 1 },
  random: new Uint8Array(16),
};
