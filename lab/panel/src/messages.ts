import { savedEditIn } from "@sanguine.build/core";
import {
  type Change,
  decodeClientMessage,
  decodeServerMessage,
  type Place,
  type Point,
  type ServerMessageKind,
  type StoredChange,
} from "@sanguine.build/proto/v1";

/** What an edit and its entry must have in common. The server adds the rest of the entry. */
export type Content = { readonly digest: string; readonly changes: ReadonlyArray<object> };

/** What a message tells a browser about one edit, and the entry if the message has it. */
export type News = {
  readonly clientId: string;
  readonly edit: string;
  readonly entry?: Uint8Array;
  readonly end: "refused" | "forgotten" | { readonly position: number };
};

const nameOf = (clientId: string, number: number): string => `${clientId}/${number}`;

const hexOf = (bytes: Uint8Array): string => Buffer.from(bytes).toString("hex");

const lyingAt = ({ parentId, order }: Place): object => ({ parentId, order: hexOf(order) });

const pointAt = ({ x, y }: Point): object => ({ x, y });

function changeOf({ kind }: Change | StoredChange): object {
  switch (kind.case) {
    case "create":
    case "created": {
      const { objectId, type, place, point, fields } = kind.value;

      return {
        ...{ does: "create", objectId, type, place: lyingAt(place), point: pointAt(point) },
        fields: fields.map(({ name, value }) => [name, value.kind]),
      };
    }

    case "setField":
    case "fieldSet": {
      const { objectId, field } = kind.value;

      return { does: "set", objectId, name: field.name, value: field.value.kind };
    }

    case "setPoint":
    case "pointSet": {
      const { objectId, point } = kind.value;

      return { does: "set point", objectId, point: pointAt(point) };
    }

    case "setOrder":
    case "orderSet": {
      const { objectId, order } = kind.value;

      return { does: "set order", objectId, order: hexOf(order) };
    }

    case "move":
    case "moved": {
      const { objectId, place, point } = kind.value;

      return { does: "move", objectId, place: lyingAt(place), point: pointAt(point) };
    }

    case "delete":
      return { does: "delete", objectId: kind.value.objectId };
    case "deleted":
      return { does: "delete", objectId: kind.value.object.id };
    default:
      return { does: "unknown" };
  }
}

type Read = {
  readonly clientId: string;
  readonly edit: string;
  readonly content: Content | undefined;
};

const unreadable: Read = { clientId: "", edit: "unreadable", content: undefined };

export function readEntry(bytes: Uint8Array): Read {
  const saved = savedEditIn(bytes);

  if (saved === undefined) {
    return unreadable;
  }

  const { clientId, number, digest, changes } = saved;

  return {
    clientId,
    edit: nameOf(clientId, number),
    content: { digest: hexOf(digest), changes: changes.map(changeOf) },
  };
}

/** The server gives a browser its client id, or the browser brings the one that it has. */
export function clientIn(message: Uint8Array): string | undefined {
  const read = decodeServerMessage(message);

  return read.ok && read.value.kind.case === "welcome" ? read.value.kind.value.clientId : undefined;
}

/** The edit that a browser sends with this message. */
export function editIn(message: Uint8Array): { edit: string; content: Content } | undefined {
  const read = decodeClientMessage(message);

  if (!read.ok || read.value.kind.case !== "edit") {
    return undefined;
  }

  const { clientId, number, digest, changes } = read.value.kind.value;

  return {
    edit: nameOf(clientId, number),
    content: { digest: hexOf(digest), changes: changes.map(changeOf) },
  };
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

    return entries.map((entry, index) => {
      const { clientId, edit } = readEntry(entry);

      return { clientId, edit, entry, end: { position: after + index + 1 } };
    });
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
