import { RefusalReason } from "../src/messages.ts";
import type {
  Ancestor,
  Author,
  Change,
  From,
  Place,
  Point,
  StoredChange,
} from "../src/messages.ts";
import type { OwnField } from "./fixture-frame.ts";

/** Each one breaks one sentence of SPEC.md about places, points or the tree. */
export const wrongTrees = {
  parent_before_object: "looks at the new parent before the object",
  parent_not_checked: "takes a parent that does not exist",
  own_id_is_a_parent: "creates an object in itself",
  move_leaves_the_point: "keeps the old point when an object moves",
  move_leaves_the_point_writer: "keeps the writer of the point when an object moves",
  writer_stays: "keeps the writer of the place when an object moves",
  same_place_skipped: "keeps the writer when the place is the same",
  drag_writes_the_place: "makes the author of a drag the writer of the place too",
  order_writes_the_point: "makes the author of a new order the writer of the point too",
  parent_from_a_later_change: "takes a parent that a later change of the edit creates",
  parent_from_the_start: "looks for the parent in the copy from before the edit",
  deleted_is_missing: "says that a deleted object is missing when it moves",
  parent_deleted_is_missing: "says that a deleted parent is missing",
  loop_not_checked: "lets an object move into itself on any level",
  loop_only_itself: "sees only the object itself as a loop",
  loop_only_two_levels: "sees a loop only on the first two levels",
  loop_only_at_the_end: "looks for loops after all changes of an edit",
  children_not_checked: "deletes an object and leaves its children",
  children_go_too: "deletes the children with their parent",
  children_from_the_start: "looks for children in the copy from before the edit",
  left_child_still_counts: "counts a child that has moved away",
  refused_edit_counts_children: "counts a child from a refused edit",
  from_ignored_on_delete: "does not compare the parent that the person saw in a delete",
  from_top_is_absent: "takes the top as a parent that nobody saw",
  drag_from_ignored: "does not compare the parent that the person saw in a drag",
  order_from_ignored: "does not compare the parent that the person saw in a new order",
  order_stays: "keeps the old order key when an object moves in its parent",
  from_ignored: "never compares the parent that the person saw",
  from_against_the_new_parent: "compares the parent that the person saw with the new one",
  from_against_the_start: "compares with the parent from before the edit",
  drag_from_against_the_start: "compares a drag with the parent from before the edit",
  from_checked_last: "looks at the parent that the person saw after all other reasons",
  depth_before_loop: "says too deep before it looks for a loop",
  depth_after_content: "looks at the level after the fields",
  no_depth: "takes any number of levels",
  depth_1_less: "refuses level 64",
  depth_1_more: "takes level 65",
  depth_without_what_is_inside: "looks only at the level of the moved object itself",
  key_cut: "keeps only 32 bytes of an order key",
  equal_keys_refused: "refuses an order key that another child has",
  key_ending_in_0_refused: "refuses an order key that ends in a zero byte",
  place_not_in_size: "leaves the place out of the size of an object",
  key_in_size: "counts the order key and the parent in the size of an object",
  point_stays: "keeps the old point when an object moves in its parent",
  move_inside_is_an_order: "stores a move as an order when only the order key is new",
  move_inside_is_a_point: "stores a move as a point when only the point is new",
  move_as_small_as_an_order: "counts 512 for a move",
  order_as_small_as_a_point: "counts 256 for a new order",
  ancestors_not_in_size: "leaves the ancestors out of the size of an entry",
  replaced_from_the_start: "stores the place from before the edit as replaced",
  deleted_without_place_writer: "gives the author as the writer of a deleted place",
  no_ancestors: "stores no ancestors",
  ancestors_from_the_start: "stores the ancestors from before the edit",
  ancestors_without_points: "stores 0, 0 for each ancestor",
  load_ignores_replaced_place: "does not compare the replaced place of a loaded entry",
  load_ignores_replaced_writer: "does not compare the writer of a replaced place that it loads",
  load_ignores_replaced_point: "does not compare the replaced point of a loaded entry",
  load_ignores_deleted_place: "does not compare the place of a deleted object that it loads",
  load_ignores_deleted_point: "does not compare the point of a deleted object that it loads",
  load_ignores_ancestors: "does not compare the ancestors in a loaded entry",
  load_allows_loop: "loads a move into something inside the object",
  load_allows_no_parent: "loads a place in a parent that does not exist",
  load_allows_children: "loads a delete that leaves a child",
  load_allows_depth: "loads an object on level 65",
  load_allows_no_place_writer: "loads a replaced place or point that nobody wrote",
  load_allows_fewer_ancestors: "loads a delete whose last ancestor is missing",
  move_writes_the_children: "makes the author of a move the writer of each child",
  changes_misses_moves: "does not list a moved object",
  changes_misses_drags: "does not list an object with a new point",
  changes_misses_orders: "does not list an object with a new order key",
  changes_lists_the_parent: "lists the new parent of a moved object",
  changes_lists_the_children: "lists the children of a moved object",
  dropped_edit_stays: "still looks at the places of a group that was dropped",
  bad_entry_leaves_a_part: "still looks at the places of a load that was refused",
  guess_on_the_old_tree: "takes parents for a guess that were there before the last group",
  place_writer_before_fields: "lists the writer of the place before those of the fields",
  point_writer_before_place: "lists the writer of the point before that of the place",
  one_writer_for_place_and_point: "stores the writer of the place also for the replaced point",
  writers_by_object: "sorts the writers of a drag and a new order of one object by property",
  empty_object_names_nobody: "lists no writer for an object without fields",
  ancestor_names_a_writer: "lists the writer of the place of each ancestor",
} as const;

export type WrongTree = keyof typeof wrongTrees;

export const isWrongTree = (name: string): name is WrongTree => Object.hasOwn(wrongTrees, name);

/** An object without its id. */
export interface Held {
  readonly type: string;
  readonly fields: ReadonlyArray<OwnField>;
  readonly place: Place;
  readonly placeWriter: Author;
  readonly point: Point;
  readonly pointWriter: Author;
}

export type HeldObjects = ReadonlyMap<string, Held>;

export interface Tree {
  objects: Map<string, Held>;
  deleted: Set<string>;
  /** How many objects lie in each parent. */
  inside: Map<string, number>;
}

const deepest = 64;
const manySteps = 1000;

const count = ({ inside }: Tree, parentId: string, by: number): void => {
  const next = (inside.get(parentId) ?? 0) + by;

  if (next === 0) {
    inside.delete(parentId);
  } else {
    inside.set(parentId, next);
  }
};

export const put = (tree: Tree, id: string, object: Held): void => {
  const old = tree.objects.get(id)?.place.parentId;
  tree.objects.set(id, object);

  if (old !== object.place.parentId) {
    count(tree, object.place.parentId, 1);

    if (old !== undefined) {
      count(tree, old, -1);
    }
  }
};

export const take = (tree: Tree, id: string): void => {
  const old = tree.objects.get(id);

  if (old && tree.objects.delete(id)) {
    count(tree, old.place.parentId, -1);
  }

  tree.deleted.add(id);
};

/** What a change is seen with: the copy at that moment, and the one from before the edit. */
export interface Scene {
  readonly tree: Tree;
  readonly start: Pick<Tree, "objects" | "inside">;
  readonly later: ReadonlyArray<Change>;
  readonly isLoad: boolean;
  readonly isGuess: boolean;
}

const {
  hasChildren,
  moved,
  objectExists,
  objectTooLarge,
  parentDeleted,
  parentMissing,
  tooDeep,
  wouldLoop,
} = RefusalReason;

/** The checks of the tree. Each one gives a reason, or null when it has nothing against a change. */
export class TreeRules {
  readonly #wrong: string | undefined;
  readonly #counted = new Set<string>();
  #old: HeldObjects = new Map();
  #left: HeldObjects = new Map();

  constructor(wrong: string | undefined) {
    this.#wrong = wrong;
  }

  /** The confirmed copy changes. */
  passed(before: HeldObjects): void {
    this.#old = before;
  }

  wasDropped(objects: HeldObjects): void {
    this.#left = this.#wrong === "dropped_edit_stays" ? objects : this.#left;
  }

  wasBad(objects: HeldObjects): void {
    this.#left = this.#wrong === "bad_entry_leaves_a_part" ? objects : this.#left;
  }

  wasRefused(changes: ReadonlyArray<Change>): void {
    for (const { kind } of this.#wrong === "refused_edit_counts_children" ? changes : []) {
      if (kind.case === "create") {
        this.#counted.add(kind.value.place.parentId);
      }
    }
  }

  left({ place }: Held): void {
    if (this.#wrong === "left_child_still_counts") {
      this.#counted.add(place.parentId);
    }
  }

  first({ tree }: Scene, { kind }: Change): number | null {
    if (kind.case !== "create" && kind.case !== "move") {
      return null;
    }

    const { objectId, place } = kind.value;

    if (this.#wrong === "deleted_is_missing" && kind.case === "move") {
      return tree.deleted.has(objectId) ? RefusalReason.objectMissing : null;
    }

    if (this.#wrong !== "parent_before_object" || place.parentId === "") {
      return null;
    }

    if (tree.deleted.has(place.parentId)) {
      return parentDeleted;
    }

    return tree.objects.has(place.parentId) ? null : parentMissing;
  }

  seen(
    { start, isLoad }: Scene,
    kind: "setPoint" | "setOrder" | "move" | "delete",
    { objectId, from }: { readonly objectId: string; readonly from?: From | undefined },
    { place }: Held,
    into?: string,
  ): number | null {
    const isIgnored =
      this.#wrong === "from_ignored" ||
      (this.#wrong === "from_ignored_on_delete" && kind === "delete") ||
      (this.#wrong === "drag_from_ignored" && kind === "setPoint") ||
      (this.#wrong === "order_from_ignored" && kind === "setOrder") ||
      (this.#wrong === "from_top_is_absent" && from?.parentId === "");

    if (isLoad || !from || isIgnored) {
      return null;
    }

    if (this.#wrong === "from_against_the_new_parent" && into !== undefined) {
      return from.parentId === into ? null : moved;
    }

    const isAtStart =
      this.#wrong === "from_against_the_start" ||
      (this.#wrong === "drag_from_against_the_start" && kind === "setPoint");

    const old = isAtStart ? start.objects.get(objectId) : undefined;

    return (old?.place ?? place).parentId === from.parentId ? null : moved;
  }

  mayDelete({ tree, start, isLoad }: Scene, id: string): number | null {
    const isUnchecked =
      this.#wrong === "children_not_checked" ||
      this.#wrong === "children_go_too" ||
      (this.#wrong === "load_allows_children" && isLoad);

    const { inside } = this.#wrong === "children_from_the_start" ? start : tree;

    const isFull = inside.has(id) || this.#counted.has(id);

    return isFull && !isUnchecked ? hasChildren : null;
  }

  mayLie(scene: Scene, id: string, { parentId }: Place, isMove: boolean): number | null {
    const reason = this.#parent(scene, id, parentId);

    if (reason !== null) {
      return reason;
    }

    const isLoop = isMove && this.#loops(scene, id, parentId);
    const isDeep = this.#isTooDeep(scene, id, parentId, isMove);

    if (isDeep && this.#wrong === "depth_before_loop") {
      return tooDeep;
    }

    if (isLoop) {
      return wouldLoop;
    }

    return isDeep && (isMove || this.#wrong !== "depth_after_content") ? tooDeep : null;
  }

  afterContent(scene: Scene, id: string, { parentId }: Place): number | null {
    return this.#wrong === "depth_after_content" && this.#isTooDeep(scene, id, parentId, false)
      ? tooDeep
      : null;
  }

  ofKey({ tree }: Scene, id: string, { parentId, order }: Place): number | null {
    if (this.#wrong === "key_ending_in_0_refused" && order.at(-1) === 0) {
      return objectTooLarge;
    }

    const isTaken =
      this.#wrong === "equal_keys_refused" &&
      [...tree.objects].some(
        ([other, { place }]) =>
          other !== id && place.parentId === parentId && Buffer.compare(place.order, order) === 0,
      );

    return isTaken ? objectExists : null;
  }

  atTheEnd({ objects }: Tree): number | null {
    if (this.#wrong !== "loop_only_at_the_end") {
      return null;
    }

    return [...objects.keys()].some((id) => this.#levelOf(objects, id) > manySteps)
      ? wouldLoop
      : null;
  }

  #parent({ tree, start, later, isLoad, isGuess }: Scene, id: string, parentId: string) {
    const isUnchecked =
      this.#wrong === "parent_not_checked" ||
      (this.#wrong === "load_allows_no_parent" && isLoad) ||
      (this.#wrong === "own_id_is_a_parent" && id === parentId) ||
      (this.#wrong === "guess_on_the_old_tree" && isGuess && this.#old.has(parentId)) ||
      (this.#wrong === "parent_from_a_later_change" &&
        later.some(({ kind }) => kind.case === "create" && kind.value.objectId === parentId));

    if (parentId === "" || isUnchecked) {
      return null;
    }

    if (tree.deleted.has(parentId)) {
      return this.#wrong === "parent_deleted_is_missing" ? parentMissing : parentDeleted;
    }

    const { objects } = this.#wrong === "parent_from_the_start" && !isLoad ? start : tree;

    return objects.has(parentId) ? null : parentMissing;
  }

  #above(objects: HeldObjects, id: string): string {
    return (this.#left.get(id) ?? objects.get(id))?.place.parentId ?? "";
  }

  #loops({ tree, isLoad }: Scene, id: string, parentId: string): boolean {
    const isUnchecked =
      this.#wrong === "loop_not_checked" ||
      this.#wrong === "loop_only_at_the_end" ||
      (this.#wrong === "load_allows_loop" && isLoad);

    const most =
      this.#wrong === "loop_only_itself"
        ? 1
        : this.#wrong === "loop_only_two_levels"
          ? 2
          : manySteps;

    let at = parentId;

    for (let step = 0; step < most && at !== "" && !isUnchecked; step += 1) {
      if (at === id) {
        return true;
      }

      at = this.#above(tree.objects, at);
    }

    return false;
  }

  #levelOf(objects: HeldObjects, id: string): number {
    let level = 0;

    for (let at = id; at !== "" && level <= manySteps; at = this.#above(objects, at)) {
      level += 1;
    }

    return level;
  }

  #isTooDeep({ tree, isLoad }: Scene, id: string, parentId: string, isMove: boolean): boolean {
    const { objects } = tree;

    const isUnchecked =
      this.#wrong === "no_depth" || (this.#wrong === "load_allows_depth" && isLoad);

    const most =
      deepest + (this.#wrong === "depth_1_more" ? 1 : this.#wrong === "depth_1_less" ? -1 : 0);

    const above = parentId === "" ? 0 : this.#levelOf(objects, parentId);

    if (isUnchecked || above > manySteps) {
      return false;
    }

    const isAlone =
      !isMove || !tree.inside.has(id) || this.#wrong === "depth_without_what_is_inside";

    return above + (isAlone ? 1 : this.#heightOf(objects, id)) > most;
  }

  #heightOf(objects: HeldObjects, id: string): number {
    let height = 1;

    for (const one of objects.keys()) {
      let at = one;

      for (let levels = 1; at !== "" && levels <= manySteps; levels += 1) {
        if (at === id) {
          height = Math.max(height, levels);
          break;
        }

        at = this.#above(objects, at);
      }
    }

    return height;
  }

  ancestors({ tree, start }: Scene, id: string): ReadonlyArray<Ancestor> {
    const { objects } = this.#wrong === "ancestors_from_the_start" ? start : tree;
    const found: Array<Ancestor> = [];
    let at = objects.get(id)?.place.parentId ?? "";

    while (at !== "" && found.length < deepest - 1 && this.#wrong !== "no_ancestors") {
      const object = objects.get(at);

      if (!object) {
        break;
      }

      const isBare = this.#wrong === "ancestors_without_points";
      found.push({ id: at, point: isBare ? { x: 0, y: 0 } : object.point });
      at = object.place.parentId;
    }

    return found;
  }
}

/** The object after a move, and what a wrong core keeps of the old one. */
export const movedTo = (
  wrong: string | undefined,
  old: Held,
  { place, point }: { readonly place: Place; readonly point: Point },
  author: Author,
): Held => {
  const isInside = old.place.parentId === place.parentId;
  const isOrderKept = wrong === "order_stays" && isInside;

  const isPointKept = wrong === "move_leaves_the_point" || (wrong === "point_stays" && isInside);

  const next = {
    place: { ...place, order: isOrderKept ? old.place.order : keyOf(wrong, place.order) },
    point: isPointKept ? old.point : point,
  };

  const isSame =
    wrong === "same_place_skipped" &&
    JSON.stringify([old.place, old.point]) === JSON.stringify([next.place, next.point]);

  return {
    ...old,
    ...next,
    placeWriter: isSame || wrong === "writer_stays" ? old.placeWriter : author,
    pointWriter: wrong === "move_leaves_the_point_writer" ? old.pointWriter : author,
  };
};

export const keyOf = (wrong: string | undefined, order: Uint8Array): Uint8Array =>
  wrong === "key_cut" ? order.slice(0, 32) : order;

export const childrenOf = (objects: HeldObjects, id: string): ReadonlyArray<string> =>
  [...objects].flatMap(([child, { place }]) => (place.parentId === id ? [child] : []));

const withoutWriters = ({ kind }: StoredChange): StoredChange | null => {
  if (kind.case === "pointSet") {
    return { kind: { ...kind, value: { ...kind.value, replacedWriter: 1 } } };
  }

  if (kind.case === "orderSet") {
    return { kind: { ...kind, value: { ...kind.value, replacedWriter: 1 } } };
  }

  if (kind.case === "moved") {
    const { value } = kind;

    return {
      kind: { ...kind, value: { ...value, replacedPlaceWriter: 1, replacedPointWriter: 1 } },
    };
  }

  if (kind.case === "deleted") {
    const { value } = kind;
    const object = { ...value.object, placeWriter: 1, pointWriter: 1 };

    return { kind: { ...kind, value: { ...value, object } } };
  }

  return null;
};

/** What a wrong core does not compare is taken away on both sides. */
export const compared = (wrong: string | undefined, change: StoredChange): StoredChange => {
  if (wrong === "load_allows_no_place_writer") {
    return withoutWriters(change) ?? change;
  }

  const { kind } = change;
  const zero: Point = { x: 0, y: 0 };
  const nowhere: Place = { parentId: "", order: Uint8Array.of(0) };

  if (kind.case === "pointSet" && wrong === "load_ignores_replaced_point") {
    return { kind: { ...kind, value: { ...kind.value, replaced: zero, replacedWriter: 1 } } };
  }

  if (kind.case === "orderSet") {
    const replaced = wrong === "load_ignores_replaced_place" ? nowhere.order : kind.value.replaced;
    const replacedWriter = wrong === "load_ignores_replaced_writer" ? 1 : kind.value.replacedWriter;

    return { kind: { ...kind, value: { ...kind.value, replaced, replacedWriter } } };
  }

  if (kind.case === "moved") {
    const { value } = kind;

    return {
      kind: {
        case: "moved",
        value: {
          ...value,
          ...(wrong === "load_ignores_replaced_place" && { replacedPlace: nowhere }),
          ...(wrong === "load_ignores_replaced_writer" && { replacedPlaceWriter: 1 }),
          ...(wrong === "load_ignores_replaced_point" && {
            replacedPoint: zero,
            replacedPointWriter: 1,
          }),
        },
      },
    };
  }

  if (kind.case === "deleted") {
    const { object, ancestors } = kind.value;

    return {
      kind: {
        case: "deleted",
        value: {
          object: {
            ...object,
            ...(wrong === "load_ignores_deleted_place" && { place: nowhere, placeWriter: 1 }),
            ...(wrong === "load_ignores_deleted_point" && { point: zero, pointWriter: 1 }),
          },
          ancestors: wrong === "load_ignores_ancestors" ? [] : ancestors,
        },
      },
    };
  }

  return change;
};

/** The ids that a list of changes adds to `changes`. */
export const listedOf = (
  wrong: string | undefined,
  changes: ReadonlyArray<Change | StoredChange>,
  objects: HeldObjects,
): ReadonlyArray<string> =>
  changes.flatMap(({ kind }) => {
    if (kind.case === "unknown") {
      return [];
    }

    if (kind.case === "deleted") {
      return [kind.value.object.id];
    }

    const { objectId } = kind.value;
    const isMove = kind.case === "move" || kind.case === "moved";
    const isDrag = kind.case === "setPoint" || kind.case === "pointSet";
    const isOrder = kind.case === "setOrder" || kind.case === "orderSet";

    const isMissed =
      (isMove && wrong === "changes_misses_moves") ||
      (isDrag && wrong === "changes_misses_drags") ||
      (isOrder && wrong === "changes_misses_orders");

    const { parentId } = isMove ? kind.value.place : { parentId: "" };

    return [
      ...(isMissed ? [] : [objectId]),
      ...(parentId !== "" && wrong === "changes_lists_the_parent" ? [parentId] : []),
      ...(isMove && wrong === "changes_lists_the_children" ? childrenOf(objects, objectId) : []),
    ];
  });
