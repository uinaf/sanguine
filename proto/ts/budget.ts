/** A buffer that grew beyond this is not kept for the next message. */
export const largestKeptBytes = 65_536;

/** How much of a compressed message is unpacked at once. */
export const sliceBytes = 16_384;

/** The most that a part of a snapshot has before it is packed, as `core.proto` says. */
export const plainPartBytes = 262_144;
