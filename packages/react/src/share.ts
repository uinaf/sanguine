export type Place = {
  /** One canvas on this device. Only one of its kind can be open on a page. */
  readonly id: string;
  /** Two parts of a page share an open canvas only when they ask for exactly the same one. */
  readonly key: string;
  readonly group?: string;
};

export type Use<T> = {
  readonly opened: Promise<T>;
  /** Closes it after the last one has left. It rejects when that did not work. */
  readonly leave: () => Promise<void>;
};

type Shared<T> = {
  readonly key: string;
  readonly group: string | undefined;
  readonly opened: Promise<T>;
  users: number;
};

type Waiting<T> = Shared<T> & {
  readonly group: string;
  readonly begin: () => Promise<T>;
  readonly resolve: (opened: Promise<T>) => void;
  readonly reject: (reason: Error) => void;
};

export type Share<T> = (place: Place, open: () => Promise<T>) => Use<T>;

/** Keeps one open canvas for all parts of a page that show it. */
export function newShare<T extends AsyncDisposable>(): Share<T> {
  const open = new Map<string, Shared<T>>();
  const closing = new Map<string, Promise<void>>();
  const waiting = new Map<string, Array<Waiting<T>>>();

  async function openAfter(before: Promise<void> | undefined, begin: () => Promise<T>): Promise<T> {
    await Promise.allSettled([before]);

    return begin();
  }

  async function close({ opened }: Shared<T>): Promise<void> {
    const [last] = await Promise.allSettled([opened]);

    if (last.status === "fulfilled") {
      await last.value[Symbol.asyncDispose]();
    }
  }

  function wait(id: string, key: string, group: string, begin: () => Promise<T>): Waiting<T> {
    const list = waiting.get(id) ?? [];
    const there = list.find((each) => each.key === key && each.group === group);

    if (there !== undefined) {
      return there;
    }

    const result = Promise.withResolvers<T>();

    const next: Waiting<T> = {
      ...{ key, group, begin, users: 0 },
      opened: result.promise,
      resolve: (opened) => result.resolve(opened),
      reject: (reason) => result.reject(reason),
    };

    list.push(next);
    waiting.set(id, list);

    return next;
  }

  function stopWaiting(id: string, held: Waiting<T>): void {
    const list = waiting.get(id);
    const at = list?.indexOf(held) ?? -1;

    if (list === undefined || at < 0) {
      return;
    }

    list.splice(at, 1);

    if (list.length === 0) {
      waiting.delete(id);
    }

    held.reject(new Error("nobody waits for this canvas any more"));
  }

  function promote(id: string): void {
    const list = waiting.get(id);
    const next = list?.[0];

    if (list === undefined || next === undefined) {
      return;
    }

    list.shift();

    if (list.length === 0) {
      waiting.delete(id);
    }

    open.set(id, next);
    next.resolve(openAfter(closing.get(id), next.begin));
  }

  return ({ id, key, group }, begin) => {
    const there = open.get(id);

    if (there !== undefined && there.key !== key) {
      if (group === undefined || there.group !== group) {
        return {
          opened: Promise.reject(
            new Error(
              `This page shows the canvas ${id} already, with another definition or address. Give this one another id.`,
            ),
          ),
          leave: () => Promise.resolve(),
        };
      }

      const held = wait(id, key, group, begin);
      let hasLeft = false;

      held.users += 1;

      return {
        opened: held.opened,
        leave: () => {
          if (hasLeft) {
            return Promise.resolve();
          }

          hasLeft = true;
          held.users -= 1;

          if (held.users === 0) {
            stopWaiting(id, held);
          }

          return Promise.resolve();
        },
      };
    }

    const shared = there ?? {
      ...{ key, group, users: 0 },
      opened: openAfter(closing.get(id), begin),
    };

    let hasLeft = false;

    shared.users += 1;
    open.set(id, shared);

    return {
      opened: shared.opened,
      leave: () => {
        if (hasLeft) {
          return Promise.resolve();
        }

        hasLeft = true;
        shared.users -= 1;

        if (shared.users > 0) {
          return Promise.resolve();
        }

        const closed = close(shared);

        open.delete(id);
        closing.set(id, closed);
        promote(id);

        return closed.finally(() => {
          if (closing.get(id) === closed) {
            closing.delete(id);
          }
        });
      },
    };
  };
}
