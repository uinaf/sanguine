import type { LiveCanvas as PromiseLiveCanvas } from "@sanguine.build/client/inside";
import type { AnyCanvas } from "@sanguine.build/core/define";
import { Context, Deferred, Effect, type Scope } from "effect";

import { type LiveCanvas, toLiveCanvas } from "./canvas.ts";
import { CanvasNotOpened } from "./errors.ts";

/** Where the canvases of a page come from. */
export class CanvasClient extends Context.Service<
  CanvasClient,
  {
    /** `report` takes what goes wrong later, when nobody waits for an answer. */
    readonly open: <C extends AnyCanvas>(
      canvas: C,
      id: string,
      report: (problem: Error) => void,
    ) => Promise<PromiseLiveCanvas<C>>;
  }
>()("@sanguine.build/effect/CanvasClient") {}

type Leaving = Map<string, Promise<void>>;

const leavingOf = new WeakMap<object, Leaving>();

function leavingIn(client: object): Leaving {
  const leaving = leavingOf.get(client) ?? new Map<string, Promise<void>>();

  leavingOf.set(client, leaving);

  return leaving;
}

function begin<Canvas extends AsyncDisposable>(
  id: string,
  leaving: Leaving,
  open: () => Promise<Canvas>,
  report: (problem: Error) => void,
) {
  const before = leaving.get(id);
  let opened: Canvas | undefined;
  let closing: Promise<void> | undefined;
  let isUnwanted = false;

  const close = async (): Promise<void> => {
    const isFirst = !isUnwanted;

    isUnwanted = true;

    if (opened !== undefined) {
      closing ??= Promise.resolve(opened[Symbol.asyncDispose]());
      await closing;
    } else if (isFirst) {
      letGo();
    }
  };

  async function openAfter(): Promise<Canvas> {
    await before;

    if (isUnwanted) {
      throw new Error("nobody waits for this canvas any more");
    }

    opened = await open();

    return opened;
  }

  const canvas = openAfter();

  async function closeLate(): Promise<void> {
    const [late] = await Promise.allSettled([canvas]);

    if (late.status === "fulfilled") {
      await close().catch((cause: unknown) => {
        report(new Error("a canvas that nobody waited for did not close", { cause }));
      });
    }
  }

  function letGo(): void {
    const gone = closeLate().finally(() => {
      if (leaving.get(id) === gone) {
        leaving.delete(id);
      }
    });

    leaving.set(id, gone);
  }

  canvas.catch(() => {});

  return { canvas, close };
}

/**
 * Opens a canvas until the scope closes. What is not sent by then stays on this device. The id is the
 * name of the definition, when it is missing.
 */
export const openCanvas = <C extends AnyCanvas>(
  canvas: C,
  { id = canvas.name }: { readonly id?: string } = {},
): Effect.Effect<LiveCanvas<C>, CanvasNotOpened, CanvasClient | Scope.Scope> =>
  Effect.gen(function* () {
    const client = yield* CanvasClient;
    const log = Effect.runForkWith(yield* Effect.context());

    const report = (problem: Error): void => {
      log(Effect.logError(problem));
    };

    const closed = yield* Deferred.make<void>();

    const opening = yield* Effect.acquireRelease(
      Effect.sync(() =>
        begin(id, leavingIn(client), () => client.open(canvas, id, report), report),
      ),
      ({ close }) =>
        Effect.promise(close).pipe(Effect.ensuring(Deferred.succeed(closed, undefined))),
    );

    const live = yield* Effect.tryPromise({
      try: () => opening.canvas,
      catch: (cause) =>
        new CanvasNotOpened({
          message: `The canvas ${id} did not open: ${Error.isError(cause) ? cause.message : String(cause)}`,
          cause,
        }),
    }).pipe(Effect.onInterrupt(() => Effect.promise(opening.close)));

    return toLiveCanvas(live, Deferred.await(closed));
  });
