import {
  ask,
  type Core,
  CoreTrapped,
  requireSameVersion,
  type WrittenObject,
} from "@sanguine.build/core";
import type { AnyCanvas, AnyNodeOf, NodeOf, NodesIn } from "@sanguine.build/core/define";
import type { Edit, Entries, Sender } from "@sanguine.build/proto/v1";
import { type Apply, Broken, type Copy, type CopyOptions, previewIn, readEntries } from "./copy.ts";
import { isListOf, isOf, type Listed, newNodes, type Nodes, type SharedNodes } from "./nodes.ts";
import { differenceOf, isEqual, readNews } from "./objects.ts";
import { type Ledger, newLedger } from "./ledger.ts";
import { newRuns, type Runs } from "./runs.ts";
import type { Confirmed } from "./seen.ts";

type How = {
  readonly openCore: () => Promise<Core>;
  readonly isAlone: boolean;
  readonly like: ReadonlyMap<string, WrittenObject> | undefined;
};

type Layer = Map<string, WrittenObject | undefined>;

type Base<C extends AnyCanvas> = {
  readonly objects: ReadonlyMap<string, WrittenObject>;
  readonly nodes: Nodes<C>;
  readonly ledger: Ledger;
  readonly revisions: ReadonlyMap<string, number>;
  readonly unread: Set<Layer>;
  readonly loaded: () => number;
  readonly shown: () => number;
  readonly hasFault: () => boolean;
  readonly leave: (user: object) => void;
  readonly load: (entries: Entries, apply: Apply) => void;
  readonly refresh: () => void;
  readonly tryOut: (by: Sender, edits: ReadonlyArray<Edit>) => Layer;
};

/** The place of one agent. What happened to its own work, it hears only from its own connection. */
export type Seat<C extends AnyCanvas> = {
  readonly target: (id: string) => { type: string; revision: number } | undefined;
  /** Fails when no core opens, before the agent connects. */
  readonly joinCopy: (options: Omit<CopyOptions, "core">) => Promise<Copy>;
  readonly nodes: Nodes<C>;
};

/** One copy of a canvas for all agents of a process. */
export type Copies<C extends AnyCanvas> = { readonly seat: () => Seat<C> };

type Part<C extends AnyCanvas> = {
  position: number;
  runs: Runs;
  historyId: string;
  base: Base<C> | undefined;
};

type View<C extends AnyCanvas> = {
  readonly base: Base<C> | undefined;
  readonly before: Layer;
};

const isStopped = ({ name }: Error): boolean => name === "CoreTrapped" || name === "CoreTooLarge";

const isUnchanged = (one: WrittenObject | undefined, other: WrittenObject | undefined): boolean =>
  one === other || (one !== undefined && other !== undefined && isEqual(one, other));

type Around<C extends AnyCanvas> = Pick<How, "like"> & {
  readonly nodeOf: SharedNodes<C>;
  readonly leave: (user: object) => void;
  readonly ended: () => void;
};

function openBase<C extends AnyCanvas>(
  canvas: C,
  core: Core,
  { ended, leave, nodeOf, ...around }: Around<C>,
): Base<C> {
  const objects = new Map<string, WrittenObject>();
  const revisions = new Map<string, number>();
  const unread = new Set<Layer>();
  const nodes = newNodes(canvas, nodeOf);
  let [loaded, shown, number] = [0, 0, 0];
  let fault: CoreTrapped | undefined;
  let { like } = around;

  function guarded<T>(work: () => T, isRefusal: (error: Error) => boolean = () => false): T {
    if (fault !== undefined) {
      throw fault;
    }

    try {
      return work();
    } catch (error) {
      if (Error.isError(error) && isRefusal(error)) {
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

  function endPreview(): void {
    ask(core, { case: "preview", value: { proposals: [] } });

    if (read().size > 0) {
      throw new Error("the core kept something of a preview");
    }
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
        const same = like?.get(id);

        objects.set(id, same !== undefined && isEqual(same, now) ? same : now);
      }
    }

    nodes.follow(objects, layer.keys());
    like = undefined;
    shown = loaded;
  }

  return {
    ...{ objects, nodes, unread, refresh, leave, revisions, ledger: newLedger(revisions) },
    loaded: () => loaded,
    shown: () => shown,
    hasFault: () => fault !== undefined,
    load: (entries, apply) => {
      guarded(
        () => {
          apply(core, entries);
        },
        ({ name }) => name === "Broken",
      );
      loaded += entries.entries.length;
    },
    tryOut: (by, edits) => {
      refresh();

      try {
        guarded(
          () => {
            previewIn(core, by, edits);
          },
          (error) => !isStopped(error),
        );

        return guarded(read);
      } finally {
        if (fault === undefined) {
          guarded(endPreview);
        }
      }
    },
  };
}

async function openChecked(openCore: () => Promise<Core>): Promise<Core> {
  const core = await openCore();

  requireSameVersion(core);

  return core;
}

export function openCopies<C extends AnyCanvas>(canvas: C): Copies<C> {
  type Known = { readonly users: Set<object>; readonly base: Promise<Base<C>> };

  const known = new Map<string, Known>();
  const nodeOf: SharedNodes<C> = new WeakMap();
  const present = new Set<object>();
  let first: Promise<Core> | undefined;

  async function enter(user: object, openCore: () => Promise<Core>): Promise<void> {
    present.add(user);

    if (known.size > 0) {
      return;
    }

    const opening = (first ??= openChecked(openCore));

    try {
      await opening;
    } catch (error) {
      if (first === opening) {
        first = undefined;
      }

      present.delete(user);
      throw error;
    }
  }

  function exit(user: object): void {
    present.delete(user);

    if (present.size === 0) {
      first = undefined;
    }
  }

  function takeFirst(): Promise<Core> | undefined {
    const taken = first;

    first = undefined;

    return taken;
  }

  function open(historyId: string, { openCore, isAlone, like }: How): Known {
    const users = new Set<object>();

    const forget = () => {
      if (known.get(historyId) === opened) {
        known.delete(historyId);
      }
    };

    const core = (isAlone ? undefined : takeFirst()) ?? openChecked(openCore);

    const base = core.then((core) => {
      return openBase(canvas, core, {
        ...{ like, nodeOf },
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

    if (!isAlone) {
      known.set(historyId, opened);
    }

    base.catch(forget);

    return opened;
  }

  function join(user: object, historyId: string, how: How): Promise<Base<C>> {
    const found = how.isAlone ? undefined : known.get(historyId);
    const { users, base } = found ?? open(historyId, how);

    users.add(user);

    return base;
  }

  return { seat: () => newSeat({ enter, exit, join }) };
}

type Room<C extends AnyCanvas> = {
  readonly enter: (user: object, openCore: () => Promise<Core>) => Promise<void>;
  readonly exit: (user: object) => void;
  readonly join: (user: object, historyId: string, how: How) => Promise<Base<C>>;
};

const newPart = <C extends AnyCanvas>(historyId: string): Part<C> => ({
  ...{ position: 0, runs: newRuns(), historyId, base: undefined },
});

function newSeat<C extends AnyCanvas>({ enter, exit, join }: Room<C>): Seat<C> {
  let view: View<C> = { base: undefined, before: new Map() };
  let mine: Layer = new Map();

  function find(id: string): WrittenObject | undefined {
    if (mine.has(id)) {
      return mine.get(id);
    }

    const { base, before } = view;

    return before.has(id) ? before.get(id) : base?.objects.get(id);
  }

  function* ids(): Generator<string, undefined> {
    const over = new Set([...mine.keys(), ...view.before.keys()]);

    for (const id of view.base?.objects.keys() ?? []) {
      if (!over.has(id)) {
        yield id;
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
    target: (id) => {
      const object = view.base?.objects.get(id);
      const revision = view.base?.revisions.get(id);

      return object && revision !== undefined ? { type: object.type, revision } : undefined;
    },
    nodes: newLayers({
      find,
      ids,
      over: () => new Set([...mine.keys(), ...view.before.keys()]),
      nodes: () => view.base?.nodes,
    }),
    async joinCopy({ openCore, historyId: its, failed }) {
      const user = {};

      await enter(user, openCore);

      const told: Layer = new Map();
      const held = new Set<Base<C>>();

      let shown = newPart<C>(its);
      let next: (Part<C> & { readonly goal: number }) | undefined;
      let proposed: Layer = new Map();
      let confirmed: Confirmed = { historyId: "", position: 0 };
      let failures = 0;
      let isAlone = false;
      let isClosed = false;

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
          const base = await join(user, part.historyId, {
            ...{ openCore, isAlone },
            like: view.base?.objects,
          });

          if (isClosed) {
            base.leave(user);

            return;
          }

          held.add(base);
          part.base = base;
          part.runs = newRuns(base.ledger);
          failures = 0;
        } catch (error) {
          failures += 1;
          failed();
          throw error;
        }
      }

      function look(): void {
        const { base, historyId } = shown;
        const touched = new Set([...mine.keys(), ...proposed.keys()]);

        base?.refresh();

        if (base === view.base) {
          [...view.before.keys()].forEach((id) => touched.add(id));
        } else {
          [...ids(), ...(base?.objects.keys() ?? [])].forEach((id) => touched.add(id));
        }

        const old = new Map([...touched].map((id) => [id, find(id)] as const));

        view.base?.unread.delete(view.before);
        view = { base, before: new Map() };
        base?.unread.add(view.before);
        confirmed = { historyId, position: base?.shown() ?? 0 };
        mine = new Map(proposed);

        for (const [id, before] of old) {
          const now = find(id);

          if (before !== now && isUnchanged(before, now)) {
            mine.set(id, before);
          } else if (before !== now && !told.has(id)) {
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
          const seen = confirmed.historyId === historyId ? confirmed.position : 0;

          next = {
            ...newPart<C>(historyId),
            goal: Math.max(next?.goal ?? shown.position, seen),
          };
          tidy();
        },
        name(historyId) {
          const part = newest();

          part.historyId = historyId;

          return part.base === undefined ? attach(part) : undefined;
        },
        load({ after, entries }, each, apply) {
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
            base.load({ after: base.loaded(), entries: more }, apply);
          }

          readEntries({ after, entries }, part.runs, each);
          part.position += entries.length;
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
          isClosed = true;
          told.clear();
          shown = newPart<C>(shown.historyId);
          next = undefined;
          proposed = new Map();
          view.base?.unread.delete(view.before);
          view = { base: undefined, before: new Map() };
          mine = new Map();
          held.forEach((base) => base.leave(user));
          held.clear();
          exit(user);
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
  readonly over: () => ReadonlySet<string>;
  readonly nodes: () => Nodes<C> | undefined;
};

const none: ReadonlyArray<never> = Object.freeze([]);

function newLayers<C extends AnyCanvas>({ find, ids, over, nodes }: Looks<C>): Nodes<C> {
  const lists = new Map<string, Listed>();
  const lookup = { get: find };
  let isOld = new Set<string>();

  function read(id: string): AnyNodeOf<C> | undefined {
    const object = find(id);

    return object === undefined ? undefined : nodes()?.read(object, lookup);
  }

  function listAll<N extends NodesIn<C>>(type: N): ReadonlyArray<NodeOf<N>> {
    const shared = nodes();

    if (shared === undefined) {
      lists.clear();

      return none;
    }

    const known = lists.get(type.name);
    const last = known !== undefined && isListOf(type, known) ? known.nodes : undefined;

    if (last !== undefined && !isOld.has(type.name)) {
      return last;
    }

    const others = over();
    const base = shared.list(type);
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
          nodes()?.read(object, lookup) === undefined
        );
      }).length,
    find: read,
    read: (object) => nodes()?.read(object, lookup),
    follow: () => {
      isOld = new Set(lists.keys());
    },
  };
}
