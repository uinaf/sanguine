const formatField = 0x08;

function readNumber(bytes: Uint8Array): number | undefined {
  let number = 0;

  for (const [index, byte] of bytes.subarray(0, 5).entries()) {
    number += (byte % 128) * 128 ** index;

    if (byte < 128) {
      return number < 2 ** 32 ? number : undefined;
    }
  }

  return undefined;
}

/**
 * The format of an entry or of a part of a snapshot. It is always the first field, so it can be read
 * when nothing else can.
 */
export const formatIn = (bytes: Uint8Array): number | undefined =>
  bytes[0] === formatField ? readNumber(bytes.subarray(1)) : undefined;
