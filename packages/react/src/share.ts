export type Place = {
  /** One canvas on this device. Only one of its kind can be open on a page. */
  readonly id: string;
  /** Two parts of a page share an open canvas only when they ask for exactly the same one. */
  readonly key: string;
};

export type Use<T> = {
  readonly opened: Promise<T>;
  /** Closes it after the last one has left. It rejects when that did not work. */
  readonly leave: () => Promise<void>;
};

type Shared<T> = { readonly key: string; readonly opened: Promise<T>; users: number };

export type Share<T> = (place: Place, open: () => Promise<T>) => Use<T>;

/** Keeps one open canvas for all parts of a page that show it. */
export function newShare<T extends AsyncDisposable>(): Share<T> {
  const open = new Map<string, Shared<T>>();
  const closing = new Map<string, Promise<void>>();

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

  return ({ id, key }, begin) => {
    const there = open.get(id);

    if (there !== undefined && there.key !== key) {
      return {
        opened: Promise.reject(
          new Error(
            `This page shows the canvas ${id} already, with another definition or address. Give this one another id.`,
          ),
        ),
        leave: () => Promise.resolve(),
      };
    }

    const shared = there ?? { key, opened: openAfter(closing.get(id), begin), users: 0 };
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

        return closed.finally(() => {
          if (closing.get(id) === closed) {
            closing.delete(id);
          }
        });
      },
    };
  };
}
