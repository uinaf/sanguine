import { ask, type Core } from "@sanguine.build/core";
import type { CanvasObject, StoredField, Value, ValueKind } from "@sanguine.build/proto/v1";

/** The ids of the objects that differ from what the last call of `onChange` told. */
export type Difference = {
  readonly changed: ReadonlySet<string>;
  readonly appeared: ReadonlySet<string>;
  readonly went: ReadonlySet<string>;
};

export type Objects = {
  /** Live. It is always one whole answer of the core. */
  readonly all: ReadonlyMap<string, CanvasObject>;
  /** Takes over what changed in the core. When this throws, everything is as before. */
  readonly follow: (core: Core) => void;
  readonly takeDifference: () => Difference;
};

type News = {
  number: number;
  isWhole: boolean;
  objects: ReadonlyArray<CanvasObject>;
  removed: ReadonlyArray<string>;
};

export const isSame = (one: Uint8Array, other: Uint8Array): boolean =>
  one.length === other.length && one.every((byte, index) => byte === other[index]);

type Unknown = { readonly unknown?: Uint8Array | undefined };

const isUnknownEqual = ({ unknown: one }: Unknown, { unknown: other }: Unknown): boolean =>
  one === other || (one !== undefined && other !== undefined && isSame(one, other));

function isKindEqual(one: ValueKind, other: ValueKind): boolean {
  switch (one.case) {
    case "nothing":
      return other.case === "nothing" && isUnknownEqual(one.value, other.value);
    case "flag":
      return other.case === "flag" && one.value === other.value;
    case "whole":
      return other.case === "whole" && one.value === other.value;
    case "text":
      return other.case === "text" && one.value === other.value;
    case "data":
      return other.case === "data" && isSame(one.value, other.value);
    case "unknown":
      return other.case === "unknown";
  }
}

const isValueEqual = (one: Value, other: Value): boolean =>
  isKindEqual(one.kind, other.kind) && isUnknownEqual(one, other);

const isFieldEqual = (one: StoredField, other: StoredField): boolean =>
  one.name === other.name &&
  isValueEqual(one.value, other.value) &&
  one.writer.id === other.writer.id &&
  isUnknownEqual(one.writer, other.writer) &&
  isUnknownEqual(one, other);

export const isEqual = (one: CanvasObject, other: CanvasObject): boolean =>
  one.id === other.id &&
  one.type === other.type &&
  one.fields.length === other.fields.length &&
  one.fields.every((field, index) => {
    const second = other.fields[index];

    return second !== undefined && isFieldEqual(field, second);
  }) &&
  isUnknownEqual(one, other);

function readNews(core: Core, after: number): News {
  const objects: Array<ReadonlyArray<CanvasObject>> = [];
  const removed: Array<ReadonlyArray<string>> = [];

  for (let page = 0; ; page += 1) {
    const output = ask(core, { case: "changes", value: { after, page } });

    if (output.case !== "changes") {
      throw new Error(`the core does not say what changed: ${output.case}`);
    }

    const { number, whole: isWhole, more } = output.value;

    objects.push(output.value.objects);
    removed.push(output.value.removedIds);

    if (!more) {
      return { number, isWhole, objects: objects.flat(), removed: removed.flat() };
    }
  }
}

export function newObjects(): Objects {
  const all = new Map<string, CanvasObject>();
  const told = new Map<string, CanvasObject | undefined>();
  let number = 0;

  const remember = (id: string) => {
    if (!told.has(id)) {
      told.set(id, all.get(id));
    }
  };

  const remove = (id: string) => {
    if (all.has(id)) {
      remember(id);
      all.delete(id);
    }
  };

  const put = (object: CanvasObject) => {
    const { id } = object;
    const old = all.get(id);

    if (old !== undefined && isEqual(old, object)) {
      return;
    }

    remember(id);

    const before = told.get(id);

    all.set(id, before !== undefined && isEqual(before, object) ? before : object);
  };

  return {
    all,
    follow: (core) => {
      const news = readNews(core, number);

      if (news.isWhole) {
        const present = new Set(news.objects.map(({ id }) => id));

        for (const id of [...all.keys()].filter((each) => !present.has(each))) {
          remove(id);
        }
      }

      for (const object of news.objects) {
        put(object);
      }

      for (const id of news.removed) {
        remove(id);
      }

      ({ number } = news);
    },
    takeDifference: () => {
      const [changed, appeared, went] = [new Set<string>(), new Set<string>(), new Set<string>()];

      for (const [id, before] of told) {
        const now = all.get(id);

        if (before === undefined && now !== undefined) {
          appeared.add(id);
        } else if (before !== undefined && now === undefined) {
          went.add(id);
        } else if (before !== now) {
          changed.add(id);
        }
      }

      told.clear();

      return { changed, appeared, went };
    },
  };
}
