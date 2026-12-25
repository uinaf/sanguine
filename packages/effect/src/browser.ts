import { openTab } from "@sanguine.build/client/browser";
import { openOn } from "@sanguine.build/client/inside";
import { Layer } from "effect";

import { CanvasClient as Service } from "./open.ts";

export type BrowserOptions = {
  /**
   * Gives the address of a canvas from its name and id. Without it, the page uses the one of
   * `startLocalServer` on its own server.
   */
  readonly url?: (name: string, id: string) => string | URL;
  /** Where `core.wasm` is, when the page does not find it by itself. */
  readonly coreUrl?: string | URL;
};

/** The same service as in the main entry, and the client of a browser for it. */
export class CanvasClient extends Service {
  static readonly browser = ({
    url = (name) => `/sanguine/canvas/${encodeURIComponent(name)}`,
    coreUrl,
  }: BrowserOptions = {}): Layer.Layer<Service> =>
    Layer.succeed(Service, {
      open: async (canvas, id, report) => {
        const tab = await openTab({
          ...{ url: url(canvas.name, id), id, report },
          ...(coreUrl === undefined ? null : { coreUrl }),
        });

        return openOn(canvas, id, tab);
      },
    });
}
