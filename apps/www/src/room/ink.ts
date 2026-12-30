import type { WriteResult } from "@sanguine.build/client/inside";
import type { WrittenObject } from "@sanguine.build/core";
import { defineCanvas, defineNode, field, type NodeOf } from "@sanguine.build/core/define";

import { openRoom } from "./index.ts";
import { clock } from "./shared.ts";

const Stroke = defineNode("stroke", {
  fields: { ink: field.string() },
  size: { width: 1, height: 1 },
});

const Drawing = defineCanvas("drawing", { nodes: [Stroke] });
const slots = 40;

export type Mark = { readonly id: string; readonly ink: string; readonly writer: string };

export async function openDrawing(initialInk: ReadonlyArray<string> = []) {
  const initial: Array<NodeOf<typeof Stroke>> = [];

  const room = await openRoom(Drawing, async (setup) => {
    const result = await setup.initialize([
      ...Array.from({ length: slots }, () => Stroke.create({ ink: "" })),
      ...initialInk.map((ink) => Stroke.create({ ink })),
    ]);

    if (result.status === "saved") {
      initial.push(...result.nodes);
    }

    return result;
  });

  const { canvas } = room;
  const order = new Map<string, number>(initial.map(({ id }, index) => [id, index]));

  function read(objects: ReadonlyArray<WrittenObject>) {
    const marks = objects.map(({ id, fields }) => {
      const ink = fields.find(({ name }) => name === "ink");

      if (ink?.value.kind.case !== "text") {
        throw new Error("A saved mark has no ink field");
      }

      if (!order.has(id)) {
        order.set(id, order.size);
      }

      return { id, ink: ink.value.kind.value, writer: ink.writer.id };
    });

    marks.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));

    return marks;
  }

  let current: Array<Mark>;

  try {
    current = read(room.shown());
  } catch (error) {
    await room.close();
    throw error;
  }

  let state = canvas.saveState();
  let started = false;
  const listeners = new Set<() => void>();

  const pending = new Map<string, Mark>();

  function refresh() {
    const next = canvas.saveState();
    const marks = read(room.shown()).map((mark) => pending.get(mark.id) ?? mark);

    const changed =
      marks.length !== current.length ||
      marks.some(({ id, ink, writer }, index) => {
        const old = current[index];

        return old?.id !== id || old.ink !== ink || old.writer !== writer;
      });

    if (!changed && next === state) {
      return;
    }

    state = next;

    if (changed) {
      current = marks;
    }

    for (const notify of listeners) {
      try {
        notify();
      } catch (error) {
        reportError(error);
      }
    }
  }

  const off = canvas.subscribe(refresh);

  async function saved(work: Promise<WriteResult>) {
    const result = await room.duringVisit(work);

    if (result.status !== "saved") {
      throw new Error(result.message);
    }
  }

  async function changeAll(changes: ReadonlyArray<Pick<Mark, "id" | "ink">>) {
    room.stopped.throwIfAborted();

    const strokes = new Map<string, NodeOf<typeof Stroke>>(
      canvas.list(Stroke).map((mark) => [mark.id, mark]),
    );

    const updates = changes.map(({ id, ink }) => {
      const stroke = strokes.get(id);

      if (!stroke) {
        throw new Error("This mark is no longer on the canvas");
      }

      return Stroke.update(stroke, { ink });
    });

    const writer = canvas.you()?.id;

    if (!writer) {
      throw new Error("Missing visitor");
    }

    const previews = changes.map(({ id, ink }): Mark => ({ id, ink, writer }));

    for (const preview of previews) {
      pending.set(preview.id, preview);
    }

    try {
      const write = saved(canvas.edit(updates));
      refresh();
      await write;
    } finally {
      const ended = previews.filter((preview) => pending.get(preview.id) === preview);

      for (const { id } of ended) {
        pending.delete(id);
      }

      if (ended.length && !room.stopped.aborted) {
        refresh();
      }
    }
  }

  return {
    stopped: room.stopped,
    marks: (): ReadonlyArray<Mark> => current,
    async receipt() {
      const { objects, undos } = await room.receipt();

      return { marks: read(objects), undos };
    },
    saveState: canvas.saveState,
    subscribe(listener: () => void) {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    async add(ink: string) {
      room.stopped.throwIfAborted();
      await saved(canvas.edit(Stroke.create({ ink })));
    },
    change: (id: string, ink: string) => changeAll([{ id, ink }]),
    changeAll,
    async play(inks: ReadonlyArray<string>, intervalMs = 80) {
      room.stopped.throwIfAborted();

      if (started) {
        throw new Error("The planner has already started");
      }

      if (inks.length !== slots || inks.some((ink) => ink === "")) {
        throw new Error(`The planner needs ${slots} strokes`);
      }

      started = true;
      await room.run({ name: "Draw the strokes", plannedObjects: slots }, async (agent) => {
        for (const [index, ink] of inks.entries()) {
          if (index > 0 && intervalMs > 0) {
            await clock.sleep(intervalMs, room.stopped);
          }

          room.stopped.throwIfAborted();
          const slot = initial[index];
          const stroke = slot && agent.get(Stroke, slot.id);

          if (!stroke) {
            throw new Error("Missing stroke");
          }

          if (stroke.ink === "") {
            const answer = await agent.edit(Stroke.update(stroke, { ink }));

            if (
              answer.status !== "saved" &&
              !(answer.status === "refused" && answer.code === "changed")
            ) {
              throw new Error(answer.message);
            }
          }
        }
      });
    },
    pause: () => room.pause(),
    resume: () => room.resume(),
    restart: () => room.restart(),
    async undo() {
      room.stopped.throwIfAborted();
      const [run] = canvas.runs();

      if (!run) {
        throw new Error("There is no drawing run to undo");
      }

      await saved(canvas.undo(run.number));
    },
    async close() {
      off();
      listeners.clear();
      await room.close();
    },
  };
}
