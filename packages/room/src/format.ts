<<<<<<< HEAD
const format = 3;
=======
/** The format that this server writes and reads. */
export const format = 2;
>>>>>>> a5ac737a562267e635219eded7f99337be68d011
const formatField = 0x08;
const oneByte = 0x80;

/**
 * Says why this version cannot read the log, or null. The format is always the first field of an
 * entry, so it can be read when nothing else of an old entry can.
 */
export function explainFormat([entry]: ReadonlyArray<Uint8Array>): string | null {
  const [field, saved = oneByte] = entry ?? [];

  if (field !== formatField || saved >= oneByte || saved === format) {
    return null;
  }

  const needed = `This canvas was saved in format ${saved}. This version needs format ${format}.`;

  return saved < format ? `${needed} If it is only data of the lab, you can delete it.` : needed;
}
