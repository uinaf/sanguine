import { openCanvas } from "@sanguine.build/client/browser";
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
  /**
   * Asks the backend of your app for a signed pass of the person who is signed in, or gives `null`
   * when this person has no access. Like `url`, it gets the name and the id of the canvas, because
   * one page can open several canvases. A function without arguments fits too.
   */
  readonly getPass?: (name: string, id: string) => Promise<string | null>;
};

/** The same service as in the main entry, and the client of a browser for it. */
export class CanvasClient extends Service {
  static readonly browser = ({
    url,
    coreUrl,
    getPass,
  }: BrowserOptions = {}): Layer.Layer<Service> =>
    Layer.succeed(Service, {
      open: (canvas, id, report) =>
        openCanvas(canvas, {
          ...{ id, report },
          ...(url === undefined ? null : { url: url(canvas.name, id) }),
          ...(coreUrl === undefined ? null : { coreUrl }),
          ...(getPass === undefined ? null : { getPass: () => getPass(canvas.name, id) }),
        }),
    });
}
