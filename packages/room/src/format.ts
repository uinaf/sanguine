import { formatIn } from "@sanguine.build/core/inside";

/** The format that this server writes and reads. */
export const format = 4;

/**
 * Says why this version cannot read the log, or null. The format is always the first field of an
 * entry, so it can be read when nothing else of an old entry can.
 */
export function explainFormat(log: ReadonlyArray<Uint8Array>): string | null {
  const formats = new Set<number>();

  for (const entry of log) {
    const saved = formatIn(entry);

    if (saved !== undefined) {
      formats.add(saved);
    }
  }

  const others = [...formats].filter((saved) => saved !== format);

  if (others.length === 0) {
    return null;
  }

  const named = [...formats].toSorted((one, other) => one - other).join(" and ");
  const needed = `This canvas was saved in format ${named}. This version needs format ${format}.`;

  return others.every((saved) => saved < format)
    ? `${needed} If it is only data of the lab, you can delete it.`
    : needed;
}
