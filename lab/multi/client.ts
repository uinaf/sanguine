import type { Tab } from "@sanguine.build/client";
import { openTab } from "@sanguine.build/client/browser";
import { editWithReceipt, historyOf, openOn, reviewState } from "@sanguine.build/client/inside";
import type { ClosedTabs } from "@sanguine.build/client/page";
import { type Core, StateCopy, type WrittenObject } from "@sanguine.build/core";
import { markOf } from "./mark.ts";
import type { Mark } from "../../apps/www/src/drawing/surface.ts";
import { readObjects } from "../../apps/www/src/room/receipt.ts";
import { Drawing, Stroke } from "../page/stroke.ts";
import { presence } from "./presence.ts";
import { recovery, trackedDevice } from "./recovery.ts";
import { joining, saveNotice } from "./save.ts";
import { maxGestures, statusWaitMs, StrokeId } from "./limits.ts";
import { array, parse } from "valibot";

function byId({ id: a }: WrittenObject, { id: b }: WrittenObject) {
  const length = Math.min(a.length, b.length);

  for (let i = 0; i < length; i++) {
    const left = a.codePointAt(i) ?? 0;
    const right = b.codePointAt(i) ?? 0;

    if (left !== right) {
      return left - right;
    }
  }

  return a.length - b.length;
}

export async function openDrawing(waiting?: (message: string) => void, denied?: AbortController) {
  const tab = await openTab({
    url: `/sanguine/canvas/${Drawing.name}`,
    id: Drawing.name,
    report: reportError,
  });

  if (!denied) {
    return drawingOn(tab, waiting);
  }

  let pending: AbortController | undefined;
  let refused = false;
  const removed = new Set<string>();

  function cancel() {
    refused = false;
    pending?.abort();
    pending = undefined;
  }

  async function check() {
    if (pending || denied?.signal.aborted) {
      return;
    }

    const request = new AbortController();
    pending = request;

    try {
      const response = await fetch("/profile/status", {
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(statusWaitMs)]),
      });

      if (request.signal.aborted) {
        return;
      }

      const blocked =
        response.status === 403 && response.headers.get("X-Canvas-Profile") === "denied";

      if (blocked && refused) {
        denied?.abort();
      }

      refused = blocked;
    } catch {
      return;
    } finally {
      if (pending === request) {
        pending = undefined;
      }
    }
  }

  return drawingOn(
    {
      ...tab,
      readerVersion: () => removed.size,
      connect(listener) {
        const stopped = new AbortController();

        const socket = tab.connect({
          ...listener,
          opened() {
            cancel();

            void reconcile().catch(() => socket.close());
          },
          closed() {
            stopped.abort();
            listener.closed();
            void check();
          },
        });

        async function reconcile() {
          const response = await fetch("/profile/removed", {
            cache: "no-store",
            redirect: "error",
            signal: AbortSignal.any([stopped.signal, AbortSignal.timeout(statusWaitMs)]),
          });

          if (!response.ok) {
            socket.close();

            return;
          }

          const ids = parse(array(StrokeId), await response.json());

          if (!stopped.signal.aborted) {
            for (const id of ids) {
              removed.add(id);
            }

            listener.opened();
          }
        }

        return socket;
      },
    },
    waiting,
    denied.signal,
    removed,
  );
}

export async function drawingOn(
  tab: Tab & { closedTabs: ClosedTabs },
  waiting?: (message: string) => void,
  denied?: AbortSignal,
  removed: ReadonlySet<string> = new Set(),
) {
  let core: Core | undefined;
  let visible: ReadonlyMap<string, WrittenObject> = new Map();
  let preview = false;
  let savedObjects: ReadonlyMap<string, WrittenObject> | undefined;
  let checked: string | undefined;
  const tracked = trackedDevice(tab.device);

  const canvas = await openOn(Drawing, Drawing.name, {
    ...tab,
    device: tracked.device,
    closedTabs: {
      ...tab.closedTabs,
      async areWaiting(person) {
        const waiting = await tab.closedTabs.areWaiting(person);
        checked = tab.closedTabs.areHidden?.() ? undefined : person;

        return waiting;
      },
    },
    onShownCore(shown, objects, hasPreview, saved) {
      core = shown;
      visible = objects;
      preview = hasPreview;
      savedObjects = saved;
    },
  });

  const progress = () => waiting?.(joining(canvas.saveState().why));
  const stop = canvas.subscribe(progress);
  progress();
  const stopLoading = () => void Promise.resolve(canvas[Symbol.asyncDispose]()).catch(tab.report);
  denied?.addEventListener("abort", stopLoading, { once: true });

  if (denied?.aborted) {
    stopLoading();
  }

  try {
    await canvas.loaded;
  } finally {
    stop();
    denied?.removeEventListener("abort", stopLoading);
  }

  let live: ReturnType<typeof presence> | undefined;
  let closed = false;
  let replaying = false;
  let viewOnly = false;
  const listeners = new Set<() => void>();
  let pending = 0;
  const gestures: Array<{ writer: string; history: string; position: number }> = [];
  let undoing = false;
  let catchingUp: { history: string; position: number } | undefined;

  function latest() {
    const last = gestures.at(-1);
    const history = historyOf(canvas);
    const state = canvas.saveState();

    return last &&
      !closed &&
      !replaying &&
      !undoing &&
      !catchingUp &&
      !pending &&
      !reconciling &&
      last.writer === canvas.you()?.id &&
      last.history === history.now &&
      history.now === history.shown &&
      !state.why &&
      state.state === "saved" &&
      !state.waiting &&
      !canvas.unsaved().length
      ? last
      : undefined;
  }

  let untracked: string | undefined;
  let marks: ReadonlyArray<Mark> = [];
  let confirmed: ReadonlyArray<Mark> = [];

  let savedAt:
    | {
        core: Core;
        position: number;
        history: string;
        exclusions: number;
        author: string | undefined;
      }
    | undefined;

  let stored = new Map<string, Mark>();
  let mine = new Set<string>();
  const creates = new Set<Mark>();
  const updates = new Map<string, Mark>();
  let shownIds: ReadonlySet<string> | ReadonlyMap<string, Mark> = stored;
  let reconciling = false;

  function refresh() {
    if (closed || !core) {
      return;
    }

    const { why } = canvas.saveState();

    if (why === "view_only" || why === "no_access") {
      viewOnly = true;
    } else if (
      !why ||
      why === "device_full" ||
      why === "device_blocked" ||
      why === "too_many_unsaved"
    ) {
      viewOnly = false;
    }

    if (
      catchingUp &&
      (catchingUp.history !== historyOf(canvas).now ||
        reviewState(canvas).position >= catchingUp.position)
    ) {
      catchingUp = undefined;
    }

    const author = canvas.you()?.id;
    const { position } = reviewState(canvas);
    const history = historyOf(canvas).shown;

    const changed =
      savedAt?.core !== core ||
      savedAt.position !== position ||
      savedAt.history !== history ||
      savedAt.exclusions !== removed.size ||
      savedAt.author !== author;

    const ordered =
      preview || changed
        ? Array.from(visible.values())
            .filter((object) => !removed.has(object.id))
            .sort(byId)
        : [];

    if (changed) {
      const objects = !preview
        ? ordered
        : (savedObjects
            ? Array.from(savedObjects.values()).sort(byId)
            : readObjects(core, StateCopy.confirmed)
          ).filter((object) => !removed.has(object.id));

      mine = new Set();
      stored = new Map();
      confirmed = objects.map((object) => {
        const mark = markOf(object);
        stored.set(mark.id, mark);

        if (mark.ink && object.placeWriter.id === author) {
          mine.add(mark.id);
        }

        return mark;
      });
      savedAt = { core, position, history, exclusions: removed.size, author };
      live?.reconcile(confirmed);
    }

    const shown = preview ? ordered.map(markOf) : confirmed;

    reconciling =
      preview &&
      (shown.length !== stored.size ||
        shown.some((mark) => {
          const saved = stored.get(mark.id);

          return saved?.ink !== mark.ink || saved.writer !== mark.writer;
        }));

    if (creates.size) {
      for (const mark of shown) {
        if (shownIds.has(mark.id)) {
          continue;
        }

        for (const preview of creates) {
          if (preview.ink === mark.ink && preview.writer === mark.writer) {
            creates.delete(preview);
            break;
          }
        }
      }
    }

    shownIds = preview ? new Set(shown.map((mark) => mark.id)) : stored;
    const edited = updates.size ? shown.map((mark) => updates.get(mark.id) ?? mark) : shown;
    marks = creates.size ? [...edited, ...creates] : edited;

    for (const notify of listeners) {
      try {
        notify();
      } catch (cause) {
        tab.report(new Error("Cannot refresh the drawing", { cause }));
      }
    }
  }

  const off = canvas.subscribe(refresh);
  refresh();

  return {
    viewOnly: () => viewOnly,
    reportHistory() {
      const { now, shown } = historyOf(canvas);
      const state = canvas.saveState();

      return canvas.you() &&
        now === shown &&
        !state.isOlder &&
        (!state.why || state.why === "view_only") &&
        !pending &&
        !reconciling &&
        !updates.size &&
        !creates.size
        ? shown
        : undefined;
    },
    canUndo: () => Boolean(latest()),
    async undo() {
      const gesture = latest();

      if (!gesture) {
        return;
      }

      undoing = true;
      refresh();

      try {
        const response = await fetch(`/undo/${gesture.position}`, {
          method: "POST",
          headers: { "X-Canvas-History": gesture.history },
        });

        if (response.status === 429) {
          return "Undo busy. Try again.";
        }

        if (response.status === 403) {
          return "No access to undo.";
        }

        if (response.status === 204) {
          const position = Number(response.headers.get("X-Canvas-Position"));

          if (!Number.isSafeInteger(position) || position <= gesture.position) {
            return "Undo unconfirmed. Check the drawing.";
          }

          catchingUp = { history: gesture.history, position };
        }

        if ([204, 409, 410, 422].includes(response.status)) {
          const index = gestures.indexOf(gesture);

          if (index >= 0) {
            gestures.splice(index, 1);
          }

          if (response.status === 410) {
            return "Stroke removed from replay. Undo skipped.";
          }

          if (response.status === 422) {
            return "Too much history to check. Undo skipped.";
          }

          return response.status === 409 ? "Stroke changed. Undo skipped." : undefined;
        }

        return "Undo unconfirmed. Check the drawing.";
      } catch {
        return "Undo unconfirmed. Check the drawing.";
      } finally {
        undoing = false;
        refresh();
      }
    },
    artists() {
      const writer = canvas.you()?.id;

      return canvas
        .runs()
        .filter(
          (run) =>
            run.person === writer &&
            run.name === "Draw a procedural sketch" &&
            (run.canStop || run.canUndo),
        )
        .map((run) => {
          const control = run.canStop ? canvas.stop : canvas.undo;

          return {
            label: `${run.canStop ? "Stop" : "Undo"} ${run.agent} #${run.number}`,
            async apply() {
              if (closed || replaying || canvas.you()?.id !== writer) {
                throw new Error("Drawing unavailable");
              }

              const answer = await control(run.number);

              if (answer.status !== "saved") {
                throw new Error(answer.message);
              }
            },
          };
        });
    },
    history() {
      const { now, shown } = historyOf(canvas);

      return now === shown && canvas.you() && !canvas.saveState().why ? shown : undefined;
    },
    pauseDrawing() {
      replaying = true;
      live?.leave();
      live = undefined;
    },
    review: recovery(
      canvas,
      tracked.record,
      () => (closed || replaying || tab.closedTabs.areHidden?.() ? undefined : checked),
      () => confirmed,
      removed,
    ),
    join(paper: SVGSVGElement) {
      replaying = false;
      live?.leave();
      live = presence(paper);
      live.reconcile(confirmed);
    },
    marks: () => marks,
    confirmedMine: (): ReadonlySet<string> => mine,
    notice() {
      const you = canvas.you();
      const { position } = reviewState(canvas);
      const unresolved = canvas.unsaved();

      return {
        author: you?.id ?? "",
        position,
        unsaved: unresolved.length,
        ...saveNotice({
          you,
          checked,
          tabs: tab.closedTabs,
          history: historyOf(canvas),
          state: canvas.saveState(),
          unresolved,
          untracked,
          pending: pending + Number(reconciling || undoing || Boolean(catchingUp)),
          confirmed: position > 0,
        }),
      };
    },
    subscribe(fn: () => void) {
      listeners.add(fn);

      return () => {
        listeners.delete(fn);
      };
    },
    async save(id: string | null, value: string) {
      if (replaying || viewOnly) {
        throw new Error(replaying ? "Read-only replay" : "View only");
      }

      if (closed) {
        throw new Error("Drawing closed");
      }

      if (id !== null && removed.has(id)) {
        throw new Error("Stroke unavailable");
      }

      const ink = id === null && live ? live.tag(value) : value;

      const preview = {
        id: id ?? `local:${crypto.randomUUID()}`,
        writer: canvas.you()?.id ?? "",
        ink,
      };

      if (id === null) {
        creates.add(preview);
      } else {
        updates.set(id, preview);
      }

      pending++;

      try {
        refresh();

        const previous =
          id === null ? undefined : canvas.list(Stroke).find((item) => item.id === id);

        if (id !== null && !previous) {
          throw new Error("Stroke unavailable");
        }

        const { result, at } = await editWithReceipt(
          canvas,
          previous ? Stroke.update(previous, { ink }) : Stroke.create({ ink }),
        );

        if (result.status === "saved" && at && preview.writer === canvas.you()?.id) {
          gestures.push({ ...at, writer: preview.writer });

          if (gestures.length > maxGestures) {
            gestures.shift();
          }
        }

        if (result.status !== "saved") {
          live?.refuse(ink);

          if (result.id === null) {
            untracked = result.message;
          }
        }
      } catch (error) {
        live?.refuse(ink);
        untracked = error instanceof Error ? error.message : "Edit failed";
        throw error;
      } finally {
        creates.delete(preview);

        if (updates.get(preview.id) === preview) {
          updates.delete(preview.id);
        }

        pending--;
        refresh();
      }
    },
    close() {
      if (!closed) {
        closed = true;
        off();
        listeners.clear();
        live?.leave();
        void Promise.resolve(canvas[Symbol.asyncDispose]()).catch(tab.report);
      }
    },
  };
}
