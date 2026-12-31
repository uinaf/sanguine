import { GrantSource, KeptReason, RunEnd } from "./messages.ts";
import type { CoreInput } from "./messages.ts";
import { isList, isRecord, partsOf } from "./values.ts";
import type { Part } from "./values.ts";

type Test = (record: ReadonlyMap<string, Part>) => boolean;

const isOneOf = (reasons: object, reason: Part): boolean =>
  Object.values(reasons).some((known) => known === reason);

const isUnknownReason: Test = (record) =>
  record.has("reason") && !isOneOf(record.has("field") ? KeptReason : RunEnd, record.get("reason"));

const isNoCase: Test = (record) => record.get("case") === "unknown";

const isUnknownKind: Test = (record) => isNoCase(record) || isUnknownReason(record);

const isUnknownPart: Test = (record) =>
  isUnknownKind(record) || record.get("unknown") !== undefined;

const isUnknownOutside: Test = (record) => isNoCase(record) || record.get("unknown") !== undefined;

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

export const hasUnknownOutsideEdits = (input: CoreInput): boolean => {
  const { kind } = input;

  if (
    kind.case === "decide" &&
    kind.value.access?.grants.some(({ source }) => !isOneOf(GrantSource, source))
  ) {
    return true;
  }

  return someRecord(input, isUnknownOutside, "edit");
};
