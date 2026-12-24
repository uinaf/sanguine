import type { CoreInput } from "./messages.ts";
import { isList, isRecord, partsOf } from "./values.ts";
import type { Part } from "./values.ts";

type Test = (record: ReadonlyMap<string, Part>) => boolean;

const isUnknownKind: Test = (record) => record.get("case") === "unknown";

const isUnknownPart: Test = (record) =>
  isUnknownKind(record) || record.get("unknown") !== undefined;

const someRecord = (message: Part, test: Test, without?: string): boolean => {
  if (isList(message)) {
    return message.some((item) => someRecord(item, test, without));
  }

  if (!isRecord(message)) {
    return false;
  }

  const parts = partsOf(message);

  return (
    test(parts) ||
    [...parts].some(([name, part]) => name !== without && someRecord(part, test, without))
  );
};

export const hasUnknownKind = (message: object): boolean => someRecord(message, isUnknownKind);

export const hasUnknownPart = (message: object): boolean => someRecord(message, isUnknownPart);

export const hasUnknownOutsideEdits = (input: CoreInput): boolean =>
  someRecord(input, isUnknownPart, "edit");
