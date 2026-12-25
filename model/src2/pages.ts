import { objectSize } from "./document.ts";
import type { ClientRecord, View } from "./messages.ts";
import { textSize } from "./values.ts";
import { packObject, Writers } from "./writers.ts";
import type { NamedObject } from "./writers.ts";

export type Part =
  | { readonly tag: "object"; readonly object: NamedObject }
  | { readonly tag: "deleted"; readonly id: string }
  | { readonly tag: "client"; readonly client: ClientRecord };

const settledInOnePart = 1000;

export type NamedView = Pick<View, "deletedIds" | "clients"> & {
  readonly objects: ReadonlyArray<NamedObject>;
};

export const partsOf = (view: NamedView): ReadonlyArray<Part> => [
  ...view.objects.map((object) => ({ tag: "object", object }) as const),
  ...view.deletedIds.map((id) => ({ tag: "deleted", id }) as const),
  ...view.clients.flatMap(splitClient),
];

const splitClient = (client: ClientRecord): ReadonlyArray<Part> => {
  const parts = Math.max(1, Math.ceil(client.settled.length / settledInOnePart));

  return Array.from({ length: parts }, (_, at) => {
    const settled = client.settled.slice(at * settledInOnePart, (at + 1) * settledInOnePart);

    return { tag: "client", client: { ...client, settled } };
  });
};

const sizeOf = (part: Part): number => {
  if (part.tag === "object") {
    return objectSize(part.object);
  }

  if (part.tag === "deleted") {
    return 16 + textSize(part.id);
  }

  return 256 + 128 * part.client.settled.length;
};

/** There is always at least one page, and each page has at least one part if there are any. */
export const cutPages = (
  parts: ReadonlyArray<Part>,
  pageSize: number,
): ReadonlyArray<ReadonlyArray<Part>> => {
  const pages: Array<Array<Part>> = [[]];
  let size = 0;

  for (const part of parts) {
    const page = pages.at(-1);

    if (page && (page.length === 0 || size + sizeOf(part) <= pageSize)) {
      page.push(part);
    } else {
      pages.push([part]);
      size = 0;
    }

    size += sizeOf(part);
  }

  return pages;
};

/** No page holds two parts of one client, because a full part is larger than a page. */
export const viewOfPart = (parts: ReadonlyArray<Part>): Omit<View, "head" | "more"> => {
  const writers = new Writers();

  const objects = parts.flatMap((part) =>
    part.tag === "object" ? [packObject(part.object, writers)] : [],
  );

  return {
    objects,
    writers: writers.list,
    deletedIds: parts.flatMap((part) => (part.tag === "deleted" ? [part.id] : [])),
    clients: parts.flatMap((part) => (part.tag === "client" ? [part.client] : [])),
  };
};
