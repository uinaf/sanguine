import type { CoreInput } from "./messages.ts";
import { isList, isRecord } from "./values.ts";

type Test = (record: Readonly<Record<string, unknown>>) => boolean;

const isUnknownKind: Test = (record) => record["case"] === "unknown";
const isUnknownPart: Test = (record) => isUnknownKind(record) || record["unknown"] !== undefined;

const someRecord = (message: unknown, test: Test, without?: string): boolean => {
  if (isList(message)) return message.some((item) => someRecord(item, test, without));
  if (!isRecord(message)) return false;
  if (test(message)) return true;
  return Object.entries(message).some(
    ([name, part]) => name !== without && someRecord(part, test, without),
  );
};

export const hasUnknownKind = (message: unknown): boolean => someRecord(message, isUnknownKind);

export const hasUnknownPart = (message: unknown): boolean => someRecord(message, isUnknownPart);

export const hasUnknownOutsideEdits = (input: CoreInput): boolean =>
  someRecord(input, isUnknownPart, "edit");
