import type { Ancestor, CanvasObject, StoredChange } from "./messages.ts";
import { zero } from "./placing.ts";
import { renumber, usesOf } from "./writers.ts";

/** What is only wrong about a place, a point, their writers or the tree. */
export const treeDamages = [
  "replaced_point",
  "replaced_point_writer",
  "replaced_order",
  "replaced_order_writer",
  "moved_replaced_parent",
  "moved_replaced_order",
  "moved_replaced_point",
  "moved_place_writer",
  "moved_point_writer",
  "deleted_parent",
  "deleted_order_key",
  "deleted_point",
  "deleted_place_writer",
  "deleted_point_writer",
  "ancestor_id",
  "ancestor_point",
  "ancestor_missing",
  "ancestor_added",
  "ancestors_swapped",
  "created_nowhere",
  "moved_nowhere",
  "moved_into_itself",
  "moved_into_the_one_before",
  "child_left",
  "replaced_point_writer_listed",
  "replaced_order_writer_listed",
  "moved_place_writer_listed",
  "moved_point_writer_listed",
  "deleted_place_writer_listed",
  "deleted_point_writer_listed",
] as const;

export type TreeDamage = (typeof treeDamages)[number];

export const isTreeDamage = (kind: string): kind is TreeDamage =>
  treeDamages.some((one) => one === kind);

/** Null when this list of changes has nothing to damage in this way. */
export const damageTree = (
  changes: ReadonlyArray<StoredChange>,
  damaged: TreeDamage,
  other: number,
): ReadonlyArray<StoredChange> | null => {
  if (damaged === "child_left") {
    return withoutChild(changes);
  }

  if (isListed(damaged)) {
    return other > 2 ? withListed(changes, listed[damaged]) : null;
  }

  for (let at = changes.length - 1; at >= 0; at -= 1) {
    const change = changes[at];
    const next = change && damageOne(change, damaged, other, changes[at - 1]);

    if (next) {
      return changes.with(at, next);
    }
  }

  return null;
};

const listed = {
  replaced_point_writer_listed: ["pointSet", 1],
  replaced_order_writer_listed: ["orderSet", 1],
  moved_place_writer_listed: ["moved", 2],
  moved_point_writer_listed: ["moved", 1],
  deleted_place_writer_listed: ["deleted", 2],
  deleted_point_writer_listed: ["deleted", 1],
} as const;

const isListed = (damaged: TreeDamage): damaged is keyof typeof listed => damaged in listed;

const withListed = (
  changes: ReadonlyArray<StoredChange>,
  [wanted, fromLast]: (typeof listed)[keyof typeof listed],
): ReadonlyArray<StoredChange> | null => {
  const placeOf = (change: StoredChange): number => usesOf([change]).length - fromLast;

  const at = changes.findLastIndex(
    (change) => change.kind.case === wanted && usesOf([change])[placeOf(change)] === 1,
  );

  const change = changes[at];

  if (!change) {
    return null;
  }

  let left = placeOf(change);

  const next = renumber(change, (writer) => {
    left -= 1;

    return left === -1 ? 2 : writer;
  });

  return changes.with(at, next);
};

const idOf = ({ kind }: StoredChange): string | null => {
  if (kind.case === "unknown") {
    return null;
  }

  return kind.case === "deleted" ? kind.value.object.id : kind.value.objectId;
};

const withoutChild = (changes: ReadonlyArray<StoredChange>): ReadonlyArray<StoredChange> | null => {
  const parents = new Set(
    changes.flatMap(({ kind }) => (kind.case === "deleted" ? [kind.value.object.id] : [])),
  );

  const at = changes.findLastIndex(
    ({ kind }) => kind.case === "deleted" && parents.has(kind.value.object.place.parentId),
  );

  return at === -1 ? null : changes.toSpliced(at, 1);
};

const damageOne = (
  change: StoredChange,
  damaged: Exclude<TreeDamage, "child_left" | keyof typeof listed>,
  other: number,
  before: StoredChange | undefined,
): StoredChange | null => {
  const { kind } = change;

  if (kind.case === "pointSet") {
    const { replaced } = kind.value;

    if (damaged === "replaced_point") {
      const value = { ...kind.value, replaced: { ...replaced, x: otherNumber(replaced.x) } };

      return { kind: { case: "pointSet", value } };
    }

    return damaged === "replaced_point_writer"
      ? { kind: { case: "pointSet", value: { ...kind.value, replacedWriter: other } } }
      : null;
  }

  if (kind.case === "orderSet") {
    if (damaged === "replaced_order") {
      const replaced = otherKey(kind.value.replaced);

      return { kind: { case: "orderSet", value: { ...kind.value, replaced } } };
    }

    return damaged === "replaced_order_writer"
      ? { kind: { case: "orderSet", value: { ...kind.value, replacedWriter: other } } }
      : null;
  }

  if (kind.case === "created") {
    const place = { ...kind.value.place, parentId: "nowhere" };

    return damaged === "created_nowhere"
      ? { kind: { case: "created", value: { ...kind.value, place } } }
      : null;
  }

  if (kind.case === "moved") {
    const { objectId, place, replacedPlace, replacedPoint } = kind.value;

    const moved = (value: Partial<typeof kind.value>): StoredChange => ({
      kind: { case: "moved", value: { ...kind.value, ...value } },
    });

    switch (damaged) {
      case "moved_replaced_parent": {
        const parentId = `${replacedPlace.parentId.slice(0, 60)}~`;

        return moved({ replacedPlace: { ...replacedPlace, parentId } });
      }

      case "moved_replaced_order":
        return moved({ replacedPlace: { ...replacedPlace, order: otherKey(replacedPlace.order) } });
      case "moved_replaced_point":
        return moved({ replacedPoint: { ...replacedPoint, y: otherNumber(replacedPoint.y) } });
      case "moved_place_writer":
        return moved({ replacedPlaceWriter: other });
      case "moved_point_writer":
        return moved({ replacedPointWriter: other });
      case "moved_nowhere":
        return moved({ place: { ...place, parentId: "nowhere" } });
      case "moved_into_itself":
        return moved({ place: { ...place, parentId: objectId } });
      case "moved_into_the_one_before": {
        const parentId = before && idOf(before);

        return parentId ? moved({ place: { ...place, parentId } }) : null;
      }

      default:
        return null;
    }
  }

  return kind.case === "deleted"
    ? damageDeleted(kind.value.object, kind.value.ancestors, damaged, other)
    : null;
};

const damageDeleted = (
  object: CanvasObject,
  ancestors: ReadonlyArray<Ancestor>,
  damaged: TreeDamage,
  other: number,
): StoredChange | null => {
  const { place, point } = object;

  const withObject = (next: Partial<CanvasObject>): StoredChange => ({
    kind: { case: "deleted", value: { object: { ...object, ...next }, ancestors } },
  });

  const withAncestors = (next: ReadonlyArray<Ancestor>): StoredChange => ({
    kind: { case: "deleted", value: { object, ancestors: next } },
  });

  const [parent, second, ...rest] = ancestors;
  const top = ancestors.at(-1);

  switch (damaged) {
    case "deleted_parent":
      return withObject({ place: { ...place, parentId: `${place.parentId.slice(0, 60)}~` } });
    case "deleted_order_key":
      return withObject({ place: { ...place, order: otherKey(place.order) } });
    case "deleted_point":
      return withObject({ point: { ...point, x: otherNumber(point.x) } });
    case "deleted_place_writer":
      return withObject({ placeWriter: other });
    case "deleted_point_writer":
      return withObject({ pointWriter: other });
    case "ancestor_id":
      return top ? withAncestors(ancestors.with(-1, { ...top, id: "nowhere" })) : null;
    case "ancestor_point": {
      const y = otherNumber(top?.point.y ?? 0);

      return top ? withAncestors(ancestors.with(-1, { ...top, point: { ...top.point, y } })) : null;
    }

    case "ancestor_missing":
      return top ? withAncestors(ancestors.slice(0, -1)) : null;
    case "ancestor_added":
      return ancestors.length < 63
        ? withAncestors([...ancestors, { id: "nowhere", point: zero }])
        : null;
    case "ancestors_swapped":
      return parent && second ? withAncestors([second, parent, ...rest]) : null;
    default:
      return null;
  }
};

const otherNumber = (value: number): number => (value === 0 ? 1 : 0);

const otherKey = (order: Uint8Array): Uint8Array =>
  order.length < 64 ? Uint8Array.from([...order, 0]) : order.with(-1, (order.at(-1) ?? 0) ^ 1);
