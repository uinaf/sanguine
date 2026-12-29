import { ask, type Core, withWriters, type WrittenObject } from "@sanguine.build/core";
import type { Agent, Author, Value, ValueKind } from "@sanguine.build/proto/v1";

/** The ids of the objects that differ from what the last call of `onChange` told. */
export type Difference = {
  readonly changed: ReadonlySet<string>;
  readonly appeared: ReadonlySet<string>;
  readonly went: ReadonlySet<string>;
};

export type Objects = {
  /** Live. It is always one whole answer of the core. */
  readonly all: ReadonlyMap<string, WrittenObject>;
  /** Read the confirmed changes before preview, without publishing an intermediate view. */
  readonly stage: (core: Core) => ReadonlyMap<string, WrittenObject>;
  /** Takes over what changed in the core. When this throws, everything is as before. */
  readonly follow: (core: Core) => void;
  readonly takeDifference: () => Difference;
};

export type News = {
  number: number;
  isWhole: boolean;
  objects: ReadonlyArray<WrittenObject>;
  removed: ReadonlyArray<string>;
};

export const isSame = (one: Uint8Array, other: Uint8Array): boolean =>
  one.length === other.length && one.every((byte, index) => byte === other[index]);

type WrittenField = WrittenObject["fields"][number];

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

const isAgentEqual = (one: Agent | undefined, other: Agent | undefined): boolean =>
  one === other ||
  (one !== undefined &&
    other !== undefined &&
    one.run === other.run &&
    one.personId === other.personId &&
    isUnknownEqual(one, other));

const isWriterEqual = (one: Author, other: Author): boolean =>
  one.id === other.id && isAgentEqual(one.agent, other.agent) && isUnknownEqual(one, other);

const isFieldEqual = (one: WrittenField, other: WrittenField): boolean =>
  one.name === other.name &&
  isValueEqual(one.value, other.value) &&
  isWriterEqual(one.writer, other.writer);

type PlaceAndPoint = Pick<WrittenObject, "place" | "placeWriter" | "point" | "pointWriter">;

const isPlaceEqual = (one: PlaceAndPoint, other: PlaceAndPoint): boolean =>
  one.place.parentId === other.place.parentId &&
  isSame(one.place.order, other.place.order) &&
  isUnknownEqual(one.place, other.place) &&
  isWriterEqual(one.placeWriter, other.placeWriter);

const isPointEqual = (one: PlaceAndPoint, other: PlaceAndPoint): boolean =>
  one.point.x === other.point.x &&
  one.point.y === other.point.y &&
  isUnknownEqual(one.point, other.point) &&
  isWriterEqual(one.pointWriter, other.pointWriter);

export const isEqual = (one: WrittenObject, other: WrittenObject): boolean =>
  one.id === other.id &&
  one.type === other.type &&
  isPlaceEqual(one, other) &&
  isPointEqual(one, other) &&
  one.fields.length === other.fields.length &&
  one.fields.every((field, index) => {
    const second = other.fields[index];

    return second !== undefined && isFieldEqual(field, second);
  });

export function readNews(core: Core, after: number): News {
  const objects: Array<ReadonlyArray<WrittenObject>> = [];
  const removed: Array<ReadonlyArray<string>> = [];

  for (let page = 0; ; page += 1) {
    const output = ask(core, { case: "changes", value: { after, page } });

    if (output.case !== "changes") {
      throw new Error(`the core does not say what changed: ${output.case}`);
    }

    const { number, whole: isWhole, more } = output.value;

    objects.push(withWriters(output.value));
    removed.push(output.value.removedIds);

    if (!more) {
      return { number, isWhole, objects: objects.flat(), removed: removed.flat() };
    }
  }
}

type Look = (id: string) => WrittenObject | undefined;

export function differenceOf(told: ReadonlyMap<string, WrittenObject | undefined>, look: Look) {
  const [changed, appeared, went] = [new Set<string>(), new Set<string>(), new Set<string>()];

  for (const [id, before] of told) {
    const now = look(id);

    if (before === undefined && now !== undefined) {
      appeared.add(id);
    } else if (before !== undefined && now === undefined) {
      went.add(id);
    } else if (before !== now) {
      changed.add(id);
    }
  }

  return { changed, appeared, went };
}

export function newObjects(): Objects {
  const all = new Map<string, WrittenObject>();
  const told = new Map<string, WrittenObject | undefined>();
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

  const put = (object: WrittenObject) => {
    const { id } = object;
    const old = all.get(id);

    if (old !== undefined && isEqual(old, object)) {
      return;
    }

    remember(id);

    const before = told.get(id);

    all.set(id, before !== undefined && isEqual(before, object) ? before : object);
  };

  function apply(news: News) {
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
  }

  let staged: { core: Core; news: News } | undefined;

  return {
    all,
    stage(core) {
      staged = undefined;
      const news = readNews(core, number);
      const saved = new Map(news.isWhole ? undefined : all);

      for (const object of news.objects) {
        saved.set(object.id, object);
      }

      for (const id of news.removed) {
        saved.delete(id);
      }

      staged = { core, news };

      return saved;
    },
    follow(core) {
      const before = staged?.core === core ? staged.news : undefined;
      const news = readNews(core, before?.number ?? number);

      if (before && !news.isWhole) {
        apply(before);
      }

      apply(news);
      staged = undefined;
    },
    takeDifference: () => {
      const difference = differenceOf(told, (id) => all.get(id));

      told.clear();

      return difference;
    },
  };
}
