import { expect, onTestFinished, vi } from "vite-plus/test";
import { closedTabsOf, newWires, welcome } from "../../packages/client/test/harness.ts";
import { decodeCoreInput } from "../../packages/core/gen/core.ts";
import { drawingOn } from "./client.ts";

export async function openDrawing(removed = new Set<string>()) {
  const wires = newWires();
  const reads: Array<number> = [];
  const loaded: Array<number> = [];
  const closedTabs = closedTabsOf({ records: new Map(), locks: new Set() });

  const opening = drawingOn(
    {
      ...wires.tab,
      readerVersion: () => removed.size,
      closedTabs,
      async openCore() {
        const core = await wires.tab.openCore();

        return {
          ...core,
          step(bytes) {
            const input = decodeCoreInput(bytes);

            if (input.ok && input.value.kind.case === "read") {
              reads.push(input.value.kind.value.page);
            }

            const output = core.step(bytes);

            if (input.ok && input.value.kind.case === "load") {
              loaded.push(input.value.kind.value.after);
            }

            return output;
          },
        };
      },
    },
    undefined,
    undefined,
    removed,
  );

  const server = await wires.line(0);
  server.tell(welcome());
  const drawing = await opening;
  onTestFinished(() => drawing.close());
  await vi.waitFor(() => expect(drawing.notice().status).toBe("Connected"));

  return { ...wires, server, drawing, reads, loaded };
}
