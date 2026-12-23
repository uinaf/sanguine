import type { Entry } from "./messages.ts";
import { isList, isRecord } from "./values.ts";

export const hasUnknownPart = (message: unknown): boolean =>
  hasUnknownKind(message) || someRecord(message, (record) => record["unknown"] !== undefined);

export const hasUnknownKind = (message: unknown): boolean =>
  someRecord(message, (record) => record["case"] === "unknown");

const someRecord = (
  message: unknown,
  test: (record: Readonly<Record<string, unknown>>) => boolean,
): boolean => {
  if (isList(message)) return message.some((item) => someRecord(item, test));
  if (!isRecord(message)) return false;
  return test(message) || Object.values(message).some((part) => someRecord(part, test));
};

export const hasUnknownField = (entry: Entry): boolean =>
  !hasUnknownKind(entry) && hasUnknownPart(entry);
