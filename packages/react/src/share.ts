import type { CanvasOptions } from "@sanguine.build/client/browser";
import type { AnyCanvas } from "@sanguine.build/core/define";

import type { Opened } from "./hooks.ts";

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
  readonly begin: () => Promise<T>;
  readonly opened: Promise<T>;
  readonly resolve: (opened: Promise<T>) => void;
  readonly reject: (reason: Error) => void;
  users: number;
};

export type Share<T> = (place: Place, open: () => Promise<T>) => Use<T>;

function conflict<T>(id: string): Use<T> {
  return {
    opened: Promise.reject(
      new Error(
        `This page shows the canvas ${id} already, with another definition or address. Give this one another id.`,
      ),
    ),
    leave: () => Promise.resolve(),
  };
}

/** Keeps one open canvas for all parts of a page that show it. */
export function newShare<T extends AsyncDisposable>(): Share<T> {
  const slots = new Map<string, Array<Shared<T>>>();
  const closing = new Map<string, Promise<void>>();

  async function openAfter(before: Promise<void> | undefined, shared: Shared<T>): Promise<T> {
    if (before !== undefined) {
      await Promise.allSettled([before]);

      if (shared.users === 0) {
        throw new Error("nobody waits for this canvas any more");
      }
    }

    return shared.begin();
  }

  async function close({ opened }: Shared<T>): Promise<void> {
    const [last] = await Promise.allSettled([opened]);

    if (last.status === "fulfilled") {
      await last.value[Symbol.asyncDispose]();
    }
  }

  function make(key: string, group: string | undefined, begin: () => Promise<T>): Shared<T> {
    const result = Promise.withResolvers<T>();

    return {
      ...{ key, group, begin, users: 0 },
      opened: result.promise,
      resolve: (opened) => result.resolve(opened),
      reject: (reason) => result.reject(reason),
    };
  }

  function start(id: string, shared: Shared<T>): void {
    shared.resolve(openAfter(closing.get(id), shared));
  }

  function use(id: string, shared: Shared<T>): Use<T> {
    let hasLeft = false;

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

        return release(id, shared);
      },
    };
  }

  function release(id: string, shared: Shared<T>): Promise<void> {
    const queue = slots.get(id);

    if (queue === undefined || queue[0] !== shared) {
      if (queue !== undefined) {
        const at = queue.indexOf(shared);

        if (at >= 0) {
          queue.splice(at, 1);
        }

        if (queue.length === 0) {
          slots.delete(id);
        }
      }

      shared.reject(new Error("nobody waits for this canvas any more"));

      return Promise.resolve();
    }

    queue.shift();

    if (queue.length === 0) {
      slots.delete(id);
    }

    const closed = close(shared);

    closing.set(id, closed);

    const next = queue[0];

    if (next !== undefined) {
      start(id, next);
    }

    return closed.finally(() => {
      if (closing.get(id) === closed) {
        closing.delete(id);
      }
    });
  }

  return ({ id, key, group }, begin) => {
    const queue = slots.get(id);
    const active = queue?.[0];

    if (queue !== undefined && active !== undefined) {
      if (active.key === key) {
        active.users += 1;

        return use(id, active);
      }

      if (group === undefined || active.group !== group) {
        return conflict<T>(id);
      }

      const waiting = queue.find((each) => each.key === key && each.group === group);

      if (waiting !== undefined) {
        waiting.users += 1;

        return use(id, waiting);
      }

      const shared = make(key, group, begin);

      shared.users = 1;
      queue.push(shared);

      return use(id, shared);
    }

    const shared = make(key, group, begin);

    shared.users = 1;
    slots.set(id, [shared]);
    start(id, shared);

    return use(id, shared);
  };
}

const share = newShare<Opened>();
const numbers = new WeakMap<AnyCanvas, number>();
let newest = 0;

function numberOf(canvas: AnyCanvas): number {
  const known = numbers.get(canvas);

  if (known !== undefined) {
    return known;
  }

  newest += 1;
  numbers.set(canvas, newest);

  return newest;
}

type Pass = NonNullable<CanvasOptions["getPass"]>;

const passNumbers = new WeakMap<Pass, number>();
let newestPass = 0;

function numberOfPass(getPass: Pass | undefined): number {
  if (getPass === undefined) {
    return 0;
  }

  const known = passNumbers.get(getPass);

  if (known !== undefined) {
    return known;
  }

  newestPass += 1;
  passNumbers.set(getPass, newestPass);

  return newestPass;
}

export type SharedCanvas = {
  readonly key: string;
  readonly use: () => Use<Opened>;
};

export function sharedCanvas<C extends AnyCanvas>(
  canvas: C,
  options: {
    readonly id: string;
    readonly url: string;
    readonly coreUrl?: string | URL | undefined;
    readonly getPass?: CanvasOptions["getPass"] | undefined;
  },
  open: () => Promise<Opened>,
): SharedCanvas {
  const { id, url, coreUrl, getPass } = options;
  const group = JSON.stringify([numberOf(canvas), id, url, String(coreUrl ?? "")]);
  const key = JSON.stringify([group, numberOfPass(getPass)]);

  return { key, use: () => share({ id, key, group }, open) };
}
