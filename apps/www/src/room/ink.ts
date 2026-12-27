import type { WriteResult } from "@sanguine.build/client/inside";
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
  const listeners = new Set<() => void>();
  const closed = new AbortController();

  async function receipt() {
    const { objects, undos } = await room.receipt();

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

    return { marks, undos };
  }

  let current = await receipt().catch(async (error: unknown) => {
    await room.close();
    throw error;
  });

  let latest = 0;
  let started = false;

  async function refresh() {
    const version = ++latest;
    const next = await receipt();

    if (version !== latest || closed.signal.aborted) {
      return;
    }

    current = next;

    for (const notify of listeners) {
      try {
        notify();
      } catch (error) {
        reportError(error);
      }
    }
  }

  async function saved(result: WriteResult) {
    if (result.status !== "saved") {
      throw new Error(result.message);
    }

    await refresh();
  }

  return {
    marks: (): ReadonlyArray<Mark> => current.marks,
    receipt,
    saveState: canvas.saveState,
    subscribe(listener: () => void) {
      const off = canvas.subscribe(listener);
      listeners.add(listener);

      return () => {
        off();
        listeners.delete(listener);
      };
    },
    async add(ink: string) {
      await saved(await canvas.edit(Stroke.create({ ink })));
    },
    async change(id: string, ink: string) {
      const stroke = canvas.list(Stroke).find((mark) => mark.id === id);

      if (!stroke) {
        throw new Error("This mark is no longer on the canvas");
      }

      await saved(await canvas.edit(Stroke.update(stroke, { ink })));
    },
    async play(inks: ReadonlyArray<string>, intervalMs = 80) {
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
            await clock.sleep(intervalMs, closed.signal);
          }

          closed.signal.throwIfAborted();
          const slot = initial[index];
          const stroke = slot && agent.get(Stroke, slot.id);

          if (!stroke) {
            throw new Error("Missing stroke");
          }

          if (stroke.ink === "") {
            const answer = await agent.edit(Stroke.update(stroke, { ink }));

            if (answer.status !== "refused" || answer.code !== "changed") {
              await saved(answer);
            }
          }
        }
      });
    },
    pause: room.pause,
    async resume() {
      await room.resume();
      await refresh();
    },
    async restart() {
      await room.restart();
      await refresh();
    },
    async undo() {
      const [run] = canvas.runs();

      if (!run) {
        throw new Error("There is no drawing run to undo");
      }

      await saved(await canvas.undo(run.number));
    },
    async close() {
      closed.abort();
      listeners.clear();
      await room.close();
    },
  };
}
