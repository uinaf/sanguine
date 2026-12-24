/** A buffer that grew beyond this is not kept for the next message. */
export const largestKeptBytes = 65_536;

/** How much of a compressed message is unpacked at once. */
export const sliceBytes = 16_384;
