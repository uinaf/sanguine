import {
  decodeClientMessage,
  decodeEntry,
  decodeServerMessage,
  type ServerMessageKind,
} from "@sanguine.build/proto/v1";

/** What a message tells a browser about one edit. */
export type News = {
  readonly clientId: string;
  readonly edit: string;
  readonly end: "refused" | "forgotten" | { readonly position: number };
};

const nameOf = (clientId: string, number: number): string => `${clientId}/${number}`;

const unreadable = { clientId: "", edit: "unreadable" };

export function readEntry(bytes: Uint8Array): { clientId: string; edit: string } {
  const entry = decodeEntry(bytes);

  if (!entry.ok) {
    return unreadable;
  }

  const { clientId, editNumber } = entry.value;

  return { clientId, edit: nameOf(clientId, editNumber) };
}

/** The server gives a browser its client id, or the browser brings the one that it has. */
export function clientIn(message: Uint8Array): string | undefined {
  const read = decodeServerMessage(message);

  return read.ok && read.value.kind.case === "welcome" ? read.value.kind.value.clientId : undefined;
}

/** The edit that a browser sends with this message. */
export function editIn(message: Uint8Array): string | undefined {
  const read = decodeClientMessage(message);

  return read.ok && read.value.kind.case === "edit"
    ? nameOf(read.value.kind.value.clientId, read.value.kind.value.number)
    : undefined;
}

export function kindOf(message: Uint8Array): ServerMessageKind["case"] {
  const read = decodeServerMessage(message);

  return read.ok ? read.value.kind.case : "unknown";
}

/** An entry tells its author that the edit is saved, just like the answer does. */
export function newsIn(message: Uint8Array): ReadonlyArray<News> {
  const read = decodeServerMessage(message);

  if (!read.ok) {
    return [];
  }

  const { kind } = read.value;

  if (kind.case === "entries") {
    const { after, entries } = kind.value;

    return entries.map((entry, index) => ({
      ...readEntry(entry),
      end: { position: after + index + 1 },
    }));
  }

  if (kind.case !== "answer") {
    return [];
  }

  const { clientId, editNumber, outcome } = kind.value;
  const edit = nameOf(clientId, editNumber);

  switch (outcome.case) {
    case "saved":
      return [{ clientId, edit, end: { position: outcome.value.position } }];
    case "refused":
    case "forgotten":
      return [{ clientId, edit, end: outcome.case }];
    default:
      return [];
  }
}
