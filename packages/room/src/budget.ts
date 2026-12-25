import { maxBytes, maxItems } from "@sanguine.build/core";

export const patience = { answerMs: 5000, betweenMs: 100, longestBetweenMs: 5000, attempts: 5 };

export const limits = { proposals: 256, items: maxItems.coreInput, bytes: maxBytes.coreInput };
export const maxEntries = 10_000;

/**
 * 0.5 s on a link of 1 Mbit/s, where a client leaves after 10 s without a whole message. The core
 * also loads pieces of this size, and never gives the memory of its largest message back.
 */
export const maxEntriesBytes = 64 * 1024;

export const proposalBytes = 256;
