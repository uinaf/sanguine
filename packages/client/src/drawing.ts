import type { GetPass } from "./client.ts";
import { Drawing } from "./drawing/model.ts";
import { drawingOn, type OpenDrawing } from "./drawing/open.ts";

export { presence as presenceLimits } from "./drawing/limits.ts";

export { Drawing, Stroke } from "./drawing/model.ts";

export type { OpenDrawing } from "./drawing/open.ts";

export type { Peer } from "./drawing/presence.ts";

export { PresenceDelivery, PresencePacket } from "./drawing/protocol.ts";

export type { DrawingState } from "./drawing/state.ts";

type Place =
  | {
      readonly id?: string;
      readonly url?: undefined;
    }
  | {
      readonly id: string;
      readonly url: string | URL;
    };

export type DrawingOptions = Place & {
  /** The address of the WebSocket for cursors and unfinished strokes. Without it, nobody sees them. */
  readonly presence?: string | URL;
  /** As in `openCanvas`. */
  readonly getPass?: GetPass;
  readonly coreUrl?: string | URL;
  readonly report?: (problem: Error) => void;
  /** Hears each change of what the drawing answers. Not before `openDrawing` has resolved. */
  readonly onChange: () => void;
};

function socketUrl(address: string | URL): URL {
  const url = new URL(address, globalThis.location.href);

  url.protocol = url.protocol.replace(/^http/u, "ws");

  return url;
}

/**
 * Opens a shared drawing in a page. It resolves before the saved marks are there, so that a page
 * without a network can say so. Only this call needs a browser: a server can import the definition.
 */
export async function openDrawing(options: DrawingOptions): Promise<OpenDrawing> {
  const { id = Drawing.name, presence, onChange, getPass, coreUrl } = options;

  if (options.url !== undefined && options.id === undefined) {
    throw new TypeError("A drawing with its own url needs its own id.");
  }

  if (id.trim() === "") {
    throw new TypeError("The id of a drawing cannot be empty.");
  }

  const url = options.url ?? `/sanguine/canvas/${encodeURIComponent(id)}`;
  const { report = reportError } = options;
  const { openTab } = await import("./browser/browser.ts");

  const tab = await openTab({
    ...{ id, url, report },
    ...(getPass && { getPass }),
    ...(coreUrl !== undefined && { coreUrl }),
  });

  return drawingOn(tab, {
    onChange,
    presence: presence === undefined ? undefined : socketUrl(presence),
  });
}
