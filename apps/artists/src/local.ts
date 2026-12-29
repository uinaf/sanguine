import { defineAgent } from "../../../packages/client/src/agent.ts";
import type { LiveCanvas } from "../../../packages/client/src/inside.ts";
import {
  defineCanvas,
  defineNode,
  field,
  type NodeId,
} from "../../../packages/core/src/define/define.ts";
import { openRuns } from "../../../packages/server/src/agents.ts";
import { slots } from "./ink.ts";
import { sketch, type Artist } from "./sketch.ts";

export const Stroke = defineNode("stroke", {
  fields: { ink: field.string() },
  size: { width: 1, height: 1 },
});
export const Drawing = defineCanvas("drawing", { nodes: [Stroke] });

type Page = LiveCanvas<typeof Drawing>;

// Local trial only. The trusted host grants one page one drawing. Do not connect
// to a provider or a fallback timer without durable authorization and a run fence.
export function localDrawing(options: {
  owner: Page;
  openTab: Parameters<typeof openRuns>[0]["openTab"];
  note: (line: string) => void;
  artist: Artist;
  seed: number;
  blanks: ReadonlyArray<NodeId<"stroke">>;
  nextStroke?: (stopped: AbortSignal) => Promise<void>;
}) {
  const { owner, openTab, note, artist, seed, nextStroke } = options;
  const person = owner.you();

  if (!person || person.agent || owner.id !== Drawing.name) {
    throw new Error("A visitor on the drawing is required");
  }

  if (options.blanks.length > slots || new Set(options.blanks).size !== options.blanks.length) {
    throw new Error("Expected a separate blank slot for each stroke");
  }

  const targets = sketch(artist, seed).map((stroke, index) => {
    const id = options.blanks[index];

    if (!id) {
      throw new Error("Too few stroke slots");
    }

    return { id, ink: JSON.stringify(stroke) };
  });

  const agent = defineAgent(Drawing, {
    name: artist,
    task: "Draw a procedural sketch",
    async run(canvas, stopped) {
      let saved = 0;

      for (const [index, { id, ink }] of targets.entries()) {
        stopped.throwIfAborted();

        if (index > 0 && nextStroke) {
          await nextStroke(stopped);
          stopped.throwIfAborted();
        }

        const stroke = canvas.get(Stroke, id);

        if (!stroke) {
          throw new Error("Missing stroke");
        }

        if (stroke.ink !== "") {
          continue;
        }

        const result = await canvas.edit(Stroke.update(stroke, { ink }));

        if (result.status === "saved") {
          saved++;
        } else if (result.status !== "refused" || result.code !== "changed") {
          throw new Error(result.message);
        }
      }

      return { saved, skipped: targets.length - saved };
    },
  });

  const runs = openRuns({ agents: [agent], canvases: [Drawing], openTab, note });
  let available = true;

  return {
    start(page: Page) {
      if (
        !available ||
        page !== owner ||
        page.you() !== person ||
        page.saveState().state !== "saved"
      ) {
        return false;
      }

      available = false;

      return runs.start(agent, person.id);
    },
    working: () => runs.isWorking(agent),
    [Symbol.asyncDispose]() {
      available = false;

      return runs[Symbol.asyncDispose]();
    },
  };
}
