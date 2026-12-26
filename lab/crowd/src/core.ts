import { type Core, withWriters } from "@sanguine.build/core";

import { decodeCoreInput, decodeCoreOutput } from "../../../packages/core/gen/core.ts";

/**
 * Watches the core a page opens. `loaded` counts the entries the core accepted. A page publishes what it
 * shows when `objects.follow` reads `changes` from that core, and only after the last page of changes
 * (`more` false); so the applied position moves then, once the client's own turn is done.
 */
export function watchCore(core: Core, onPublished: (loaded: number) => void): Core {
  let loaded = 0;

  return {
    version: core.version,
    step: (input) => {
      const asked = decodeCoreInput(input);
      const output = core.step(input);

      if (asked.ok) {
        const kind = asked.value.kind;

        if (kind.case === "load") {
          const said = decodeCoreOutput(output);
          const { after, entries } = kind.value;

          if (said.ok && said.value.kind.case === "done" && after === loaded) {
            loaded = after + entries.length;
          }
        } else if (kind.case === "changes") {
          const said = decodeCoreOutput(output);

          if (said.ok && said.value.kind.case === "changes" && !said.value.kind.value.more) {
            const reached = loaded;
            let isPublished = true;

            try {
              withWriters(said.value.kind.value);
            } catch {
              isPublished = false;
            }

            if (isPublished) {
              queueMicrotask(() => {
                onPublished(reached);
              });
            }
          }
        }
      }

      return output;
    },
  };
}
