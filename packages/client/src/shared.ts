import {
  ask,
  type Core,
  CoreTrapped,
  requireSameVersion,
  type WrittenObject,
} from "@sanguine.build/core";
import type { AnyCanvas, AnyNodeOf, NodeOf, NodesIn } from "@sanguine.build/core/define";
import type { Edit, Entries, Sender } from "@sanguine.build/proto/v1";
import { Broken, type Copy, type CopyOptions, loadInto, previewIn, readEntries } from "./copy.ts";
import { isListOf, isOf, type Listed, newNodes, type Nodes } from "./nodes.ts";
import { differenceOf, isEqual, readNews } from "./objects.ts";
import { newRuns, type Runs } from "./runs.ts";
import type { Confirmed } from "./seen.ts";

type OpenCore = () => Promise<Core>;

type Layer = Map<string, WrittenObject | undefined>;

type Base<C extends AnyCanvas> = {
  readonly objects: ReadonlyMap<string, WrittenObject>;
  readonly nodes: Nodes<C>;
  readonly unread: Set<Layer>;
  readonly loaded: () => number;
  readonly shown: () => number;
  readonly hasFault: () => boolean;
  readonly leave: (user: object) => void;
  readonly load: (entries: Entries) => void;
  readonly refresh: () => void;
  readonly tryOut: (by: Sender, edits: ReadonlyArray<Edit>) => Layer;
};

/** The place of one agent. What happened to its own work, it hears only from its own connection. */
export type Seat<C extends AnyCanvas> = {
  readonly joinCopy: (options: Omit<CopyOptions, "core">) => Copy;
  readonly nodes: Nodes<C>;
};

/** One copy of a canvas for all agents of a process. */
export type Copies<C extends AnyCanvas> = { readonly seat: () => Seat<C> };

type Part<C extends AnyCanvas> = {
  position: number;
  readonly runs: Runs;
  historyId: string;
  base: Base<C> | undefined;
  hasNews: boolean;
};

type View<C extends AnyCanvas> = {
  readonly base: Base<C> | undefined;
  readonly before: Layer;
  isBlank: boolean;
};

const isUnchanged = (one: WrittenObject | undefined, other: WrittenObject | undefined): boolean =>
  one === other || (one !== undefined && other !== undefined && isEqual(one, other));

function openBase<C extends AnyCanvas>(
  canvas: C,
  core: Core,
  { ended, leave }: Pick<Base<C>, "leave"> & { readonly ended: () => void },
): Base<C> {
  const objects = new Map<string, WrittenObject>();
  const unread = new Set<Layer>();
  const nodes = newNodes(canvas, { areShared: true });
  let [loaded, shown, number] = [0, 0, 0];
  let fault: CoreTrapped | undefined;

  function guarded<T>(work: () => T): T {
    if (fault !== undefined) {
      throw fault;
    }

    try {
      return work();
    } catch (error) {
      if (Error.isError(error) && error.name === "Broken") {
        throw error;
      }

      fault = new CoreTrapped("the shared copy of the canvas stopped", { cause: error });
      ended();
      throw fault;
    }
  }

  function read(): Layer {
    const news = readNews(core, number);
    const gone = news.isWhole ? [...objects.keys()] : news.removed;

    const layer: Layer = new Map([
      ...gone.map((id) => [id, undefined] as const),
      ...news.objects.map((object) => [object.id, object] as const),
    ]);

    ({ number } = news);

    return new Map([...layer].filter(([id, now]) => !isUnchanged(objects.get(id), now)));
  }

  function refresh(): void {
    if (shown === loaded) {
      return;
    }

    const layer = guarded(read);

    for (const [id, now] of layer) {
      for (const before of unread) {
        if (!before.has(id)) {
          before.set(id, objects.get(id));
        }
      }

      if (now === undefined) {
        objects.delete(id);
      } else {
        objects.set(id, now);
      }
    }

    nodes.follow(objects, layer.keys());
    shown = loaded;
  }

  return {
    ...{ objects, nodes, unread, refresh, leave },
    loaded: () => loaded,
    shown: () => shown,
    hasFault: () => fault !== undefined,
    load: (entries) => {
      guarded(() => {
        loadInto(core, entries);
      });
      loaded += entries.entries.length;
    },
    tryOut: (by, edits) => {
      refresh();

      return guarded(() => {
        previewIn(core, by, edits);

        const layer = read();

        ask(core, { case: "preview", value: { proposals: [] } });

        if (read().size > 0) {
          throw new Error("the core kept something of a preview");
        }

        return layer;
      });
    },
  };
}

export function openCopies<C extends AnyCanvas>(canvas: C): Copies<C> {
  type Known = { readonly users: Set<object>; readonly base: Promise<Base<C>> };

  const known = new Map<string, Known>();

  function open(historyId: string, openCore: OpenCore): Known {
    const users = new Set<object>();

    const forget = () => {
      if (known.get(historyId) === opened) {
        known.delete(historyId);
      }
    };

    const base = openCore().then((core) => {
      requireSameVersion(core);

      return openBase(canvas, core, {
        ended: forget,
        leave: (user) => {
          users.delete(user);

          if (users.size === 0) {
            forget();
          }
        },
      });
    });

    const opened = { users, base };

    base.catch(forget);

    return opened;
  }

  function join(
    user: object,
    historyId: string,
    { openCore, isAlone }: { readonly openCore: OpenCore; readonly isAlone: boolean },
  ): Promise<Base<C>> {
    const found = isAlone ? undefined : known.get(historyId);
    const { users, base } = found ?? open(historyId, openCore);

    users.add(user);

    if (found === undefined && !isAlone) {
      known.set(historyId, { users, base });
    }

    return base;
  }

  return { seat: () => newSeat(join) };
}

type Join<C extends AnyCanvas> = (
  user: object,
  historyId: string,
  how: { readonly openCore: OpenCore; readonly isAlone: boolean },
) => Promise<Base<C>>;

const newPart = <C extends AnyCanvas>(historyId: string): Part<C> => ({
  ...{ position: 0, runs: newRuns(), historyId, base: undefined, hasNews: false },
});

function newSeat<C extends AnyCanvas>(join: Join<C>): Seat<C> {
  let view: View<C> = { base: undefined, before: new Map(), isBlank: true };
  let mine: Layer = new Map();

  function find(id: string): WrittenObject | undefined {
    if (mine.has(id)) {
      return mine.get(id);
    }

    const { base, before, isBlank } = view;

    return isBlank || before.has(id) ? before.get(id) : base?.objects.get(id);
  }

  function* ids(): Generator<string, undefined> {
    const over = new Set([...mine.keys(), ...view.before.keys()]);

    if (!view.isBlank) {
      for (const id of view.base?.objects.keys() ?? []) {
        if (!over.has(id)) {
          yield id;
        }
      }
    }

    for (const id of over) {
      if (find(id) !== undefined) {
        yield id;
      }
    }

    return undefined;
  }

  return {
    nodes: newLayers({
      find,
      ids,
      over: () => (view.isBlank ? undefined : new Set([...mine.keys(), ...view.before.keys()])),
      nodes: () => view.base?.nodes,
    }),
    joinCopy({ openCore, historyId: its, failed }) {
      const user = {};
      const told: Layer = new Map();
      const held = new Set<Base<C>>();

      let shown = newPart<C>(its);
      let next: (Part<C> & { readonly goal: number }) | undefined;
      let proposed: Layer = new Map();
      let confirmed: Confirmed = { historyId: "", position: 0 };
      let failures = 0;
      let isAlone = false;

      const newest = (): Part<C> => next ?? shown;

      function tidy(): void {
        for (const base of held) {
          if (![shown.base, next?.base, view.base].includes(base)) {
            held.delete(base);
            base.leave(user);
          }
        }
      }

      async function attach(part: Part<C>): Promise<void> {
        try {
          const base = await join(user, part.historyId, { openCore, isAlone });

          held.add(base);
          part.base = base;
          failures = 0;
        } catch (error) {
          failures += 1;
          failed();
          throw error;
        }
      }

      function look(): void {
        const { base, hasNews } = shown;
        const isOther = base !== view.base;

        if (hasNews) {
          base?.refresh();
        }

        const touched = new Set([...mine.keys(), ...proposed.keys()]);

        if (isOther) {
          [...ids()].forEach((id) => touched.add(id));
        } else if (hasNews) {
          [...view.before.keys()].forEach((id) => touched.add(id));
        }

        if (hasNews && (isOther || view.isBlank)) {
          [...(base?.objects.keys() ?? [])].forEach((id) => touched.add(id));
        }

        const old = new Map([...touched].map((id) => [id, find(id)] as const));

        if (isOther) {
          view.base?.unread.delete(view.before);
          view = { base, before: new Map(), isBlank: true };
        }

        if (hasNews) {
          view.before.clear();
          view.isBlank = false;
          base?.unread.add(view.before);
          shown.hasNews = false;
          confirmed = { historyId: shown.historyId, position: base?.shown() ?? 0 };
        }

        const last = mine;

        mine = new Map();

        for (const [id, now] of proposed) {
          if (!view.before.has(id)) {
            const before = old.get(id);

            mine.set(id, isUnchanged(before, now) ? before : now);
          }
        }

        for (const [id, now] of last) {
          if (view.before.has(id)) {
            mine.set(id, now);
          }
        }

        for (const [id, before] of old) {
          if (!told.has(id) && !isUnchanged(before, find(id))) {
            told.set(id, before);
          }
        }

        tidy();
      }

      return {
        objects: newReader(find, ids),
        takeDifference() {
          const difference = differenceOf(
            new Map([...told].filter(([id, before]) => !isUnchanged(before, find(id)))),
            find,
          );

          told.clear();

          return difference;
        },
        confirmed: () => confirmed,
        failures: () => failures,
        shown: () => shown,
        newest,
        all: () => (next === undefined ? [shown] : [next, shown]),
        isLoading: () => next !== undefined,
        lacksCore: () => next !== undefined && next.base === undefined && next.historyId !== "",
        openCore: () => (next === undefined ? Promise.resolve() : attach(next)),
        async follow(historyId, goal) {
          const part = { ...newPart<C>(historyId), goal };

          await attach(part);
          next = part;
          tidy();
        },
        restart(historyId) {
          next = { ...newPart<C>(historyId), goal: next?.goal ?? shown.position };
          tidy();
        },
        name(historyId) {
          const part = newest();

          part.historyId = historyId;

          return part.base === undefined ? attach(part) : undefined;
        },
        load({ after, entries }, each) {
          const part = newest();
          const { base } = part;

          if (after !== part.position) {
            throw new Broken(`the next entries follow ${after}, and this tab has ${part.position}`);
          }

          if (base === undefined) {
            throw new Broken("there is no core to take the entries");
          }

          const more = entries.slice(base.loaded() - after);

          if (more.length > 0) {
            base.load({ after: base.loaded(), entries: more });
          }

          readEntries({ after, entries }, part.runs, each);
          part.position += entries.length;
          part.hasNews = true;
        },
        preview(by, edits) {
          const { base } = shown;

          if (edits.length === 0) {
            proposed = new Map();

            return;
          }

          if (base === undefined) {
            throw new Broken("there is no core to show the open edits");
          }

          const hadFault = base.hasFault();

          try {
            proposed = base.tryOut(by, edits);
          } catch (error) {
            isAlone ||= !hadFault && base.hasFault();
            throw error;
          }
        },
        changeOver() {
          if (next?.base !== undefined && next.position >= next.goal) {
            shown = next;
            next = undefined;
          }
        },
        refresh: look,
        close() {
          view.base?.unread.delete(view.before);
          held.forEach((base) => base.leave(user));
          held.clear();
        },
      };
    },
  };
}

function newReader(
  find: (id: string) => WrittenObject | undefined,
  ids: () => Generator<string, undefined>,
): ReadonlyMap<string, WrittenObject> {
  function* entries(): Generator<[string, WrittenObject], undefined> {
    for (const id of ids()) {
      const object = find(id);

      if (object !== undefined) {
        yield [id, object];
      }
    }

    return undefined;
  }

  const reader: ReadonlyMap<string, WrittenObject> = {
    get: find,
    has: (id) => find(id) !== undefined,
    get size() {
      return [...ids()].length;
    },
    keys: ids,
    entries,
    values: function* values() {
      for (const [, object] of entries()) {
        yield object;
      }

      return undefined;
    },
    forEach: (each) => {
      for (const [id, object] of entries()) {
        each(object, id, reader);
      }
    },
    [Symbol.iterator]: entries,
  };

  return reader;
}

type Looks<C extends AnyCanvas> = {
  readonly find: (id: string) => WrittenObject | undefined;
  readonly ids: () => Iterable<string>;
  readonly over: () => ReadonlySet<string> | undefined;
  readonly nodes: () => Nodes<C> | undefined;
};

function newLayers<C extends AnyCanvas>({ find, ids, over, nodes }: Looks<C>): Nodes<C> {
  const lists = new Map<string, Listed>();
  let isOld = new Set<string>();

  function read(id: string): AnyNodeOf<C> | undefined {
    const object = find(id);

    return object === undefined ? undefined : nodes()?.read(object);
  }

  function listAll<N extends NodesIn<C>>(type: N): ReadonlyArray<NodeOf<N>> {
    const known = lists.get(type.name);
    const last = known !== undefined && isListOf(type, known) ? known.nodes : undefined;

    if (last !== undefined && !isOld.has(type.name)) {
      return last;
    }

    const others = over();
    const base = others === undefined ? [] : (nodes()?.list(type) ?? []);
    const places = new Set(others);

    const inPlace = base.flatMap((node) => {
      const now = places.delete(node.id) ? read(node.id) : node;

      return now !== undefined && isOf(type, now) ? [now] : [];
    });

    const added = [...places].flatMap((id) => {
      const now = read(id);

      return now !== undefined && isOf(type, now) ? [now] : [];
    });

    const isSameAs = (
      list: ReadonlyArray<NodeOf<N>> | undefined,
    ): list is ReadonlyArray<NodeOf<N>> =>
      list !== undefined &&
      list.length === inPlace.length + added.length &&
      list.every((node, index) => node === (inPlace[index] ?? added[index - inPlace.length]));

    const own = isSameAs(last) ? last : Object.freeze([...inPlace, ...added]);
    const all = isSameAs(base) ? base : own;

    lists.set(type.name, { type: type.name, nodes: all });
    isOld.delete(type.name);

    return all;
  }

  return {
    get: (type, id) => {
      const node = read(id);

      return node !== undefined && isOf(type, node) ? node : undefined;
    },
    list: (type, where) => (where === undefined ? listAll(type) : listAll(type).filter(where)),
    leftOut: (type) =>
      [...ids()].filter((id) => {
        const object = find(id);

        return (
          object !== undefined &&
          (type === undefined || object.type === type.name) &&
          nodes()?.read(object) === undefined
        );
      }).length,
    find: read,
    read: (object) => nodes()?.read(object),
    follow: () => {
      isOld = new Set(lists.keys());
    },
  };
}
