import { maxBytes, maxItems } from "@sanguine.build/core";

export const patience = { answerMs: 5000, betweenMs: 100, longestBetweenMs: 5000, attempts: 5 };

export const limits = { proposals: 256, items: maxItems.coreInput, bytes: maxBytes.coreInput };
export const maxEntries = 10_000;
export const maxEntriesBytes = 4 * 1024 * 1024;

export const proposalBytes = 256;
