import {
  ask,
  type Core,
  openCore,
  StateCopy,
  withWriters,
  type WrittenObject,
} from "@sanguine.build/core";
import { decodeEntry } from "@sanguine.build/proto/v1";

export function readObjects(core: Core, copy: StateCopy) {
  const objects: Array<WrittenObject> = [];

  for (let page = 0; ; page += 1) {
    const view = ask(core, { case: "read", value: { copy, page } });

    if (view.case !== "view" && view.case !== "shown") {
      throw new Error(`Cannot read the canvas: ${view.case}`);
    }

    objects.push(...withWriters(view.value));

    if (!view.value.more) {
      return objects;
    }
  }
}

export async function replay(module: WebAssembly.Module, entries: Array<Uint8Array>) {
  const core = await openCore(module);
  const loaded = ask(core, { case: "load", value: { after: 0, entries } });

  if (loaded.case !== "done") {
    throw new Error(`Cannot replay the canvas: ${loaded.case}`);
  }

  const undos = entries.filter((bytes) => {
    const entry = decodeEntry(bytes);

    if (!entry.ok) {
      throw new Error("Unreadable entry in the saved canvas");
    }

    return entry.value.kind.case === "undo";
  }).length;

  return { objects: readObjects(core, StateCopy.confirmed), undos };
}
