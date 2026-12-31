import { openCore } from "@sanguine.build/core";
import { coreUrl as usualUrl } from "@sanguine.build/core/url";
import type { AnyCanvas } from "@sanguine.build/core/define";
import { pageBytes } from "@sanguine.build/proto/protocol";
import { quietAnswer, quietQuestion } from "@sanguine.build/proto/quiet";
import { instance, parse } from "valibot";

import { newNow } from "../clock.ts";
import type { Clock, GetPass, Listener, Socket, Tab } from "../client.ts";
import { Drawing } from "../drawing/model.ts";
import { drawingOn, type OpenDrawing } from "../drawing/open.ts";
import { type LiveCanvas, openOn } from "../inside.ts";
import type { ClosedTabs } from "../page.ts";
import { openPasses } from "../passes.ts";
import { newOpener } from "./device.ts";
import { openTurns } from "./turns.ts";

export type {
  Hold,
  Kept,
  LiveCanvas,
  Run,
  SaveState,
  Unsaved,
  UnsavedWork,
  WriteResult,
} from "../inside.ts";

export type TabOptions = {
  /** The exact address of the canvas on its server. It can be relative to the page. */
  readonly url: string | URL;
  /** Keeps the unsent edits of this canvas apart from those of every other one on this origin. */
  readonly id: string;
  readonly report: (problem: Error) => void;
  /** Where `core.wasm` is, when it is not beside our code. */
  readonly coreUrl?: string | URL;
  /**
   * Asks the backend of your app for a signed pass of the person who is signed in, or gives `null` when
   * this person has no access. The page calls it before it connects and before a pass ends, and again
   * after a pause when it fails. The server of `startLocalServer` needs none.
   */
  readonly getPass?: GetPass;
  /** If the server keeps a lost page's place, ask for a fresh pass and shorten one pause to return. */
  readonly placeKeptMs?: number;
};

const openRecords = newOpener();

export type BrowserTab = Tab & {
  readonly closedTabs: ClosedTabs;
  /** Gives back the record of the canvas. `openPage` and `openOn` do that when they close. */
  readonly close: () => Promise<void>;
};

const clock: Clock = {
  now: newNow(() => performance.now(), Date.now),
  sleep: (ms, stopped) =>
    new Promise((resolve) => {
      const timer = setTimeout(resolve, ms);

      stopped.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
    }),
};

function watchSight(hear: (isInSight: boolean) => void): () => void {
  const tell = () => {
    hear(document.visibilityState === "visible");
  };

  document.addEventListener("visibilitychange", tell);
  tell();

  return () => {
    document.removeEventListener("visibilitychange", tell);
  };
}

const cores = new Map<string, Promise<WebAssembly.Module>>();

function loadCore(url: string): Promise<WebAssembly.Module> {
  const known = cores.get(url);

  if (known !== undefined) {
    return known;
  }

  const loading = WebAssembly.compileStreaming(fetch(url)).catch((cause: unknown) => {
    cores.delete(url);
    throw new Error(`core.wasm did not load from ${url}. Give its address as coreUrl.`, { cause });
  });

  cores.set(url, loading);

  return loading;
}

function socketUrl(url: string | URL): URL {
  const full = new URL(url, globalThis.location.href);

  full.protocol = full.protocol.replace(/^http/u, "ws");

  return full;
}

const returnCode = 4000;

function connectTo(url: URL, { opened, answered, received, closed }: Listener): Socket {
  const socket = new WebSocket(url);
  let code: number | undefined;

  socket.binaryType = "arraybuffer";
  socket.addEventListener("open", opened);
  socket.addEventListener("close", closed);
  socket.addEventListener("message", ({ data }) => {
    if (data === quietAnswer) {
      answered();

      return;
    }

    received(new Uint8Array(parse(instance(ArrayBuffer), data)));
  });

  return {
    get bufferedAmount() {
      return socket.bufferedAmount;
    },
    send: (message) => {
      socket.send(new Uint8Array(message));
    },
    ask: () => {
      socket.send(quietQuestion);
    },
    willReturn: () => {
      code = returnCode;
    },
    close: () => {
      socket.close(code);
    },
  };
}

/**
 * Everything that `openPage` and `openOn` need of a browser. When the browser keeps nothing for
 * this page, it rejects with an error whose name is `DeviceUnavailable`.
 */
export async function openTab(options: TabOptions): Promise<BrowserTab> {
  const { id, report, coreUrl = usualUrl, getPass, placeKeptMs } = options;
  const url = socketUrl(options.url);
  const loading = loadCore(String(coreUrl));

  loading.catch(() => {});

  const { device, closedTabs } = await openRecords(id, report);

  const module = await loading.catch(async (error: unknown) => {
    await closedTabs.free(Promise.resolve());
    throw error;
  });

  const passes =
    getPass &&
    openPasses({ getPass, placeKeptMs, turns: openTurns(), clock, random: Math.random, report });

  return {
    ...{ device, closedTabs, passes, clock, report, watchSight, random: Math.random },
    close: () => {
      passes?.close();

      return closedTabs.free(Promise.resolve());
    },
    newName: () => crypto.getRandomValues(new Uint8Array(pageBytes)),
    openCore: () => openCore(module),
    connect: (listener) => connectTo(url, listener),
    digest: async (content) =>
      new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(content))),
  };
}

export type CanvasOptions = Partial<TabOptions>;

/**
 * Opens a canvas in a page, until it is disposed. Without options it is the one of `startLocalServer`
 * on the server of the page, its id is the name of the definition, and problems go to the console.
 */
export async function openCanvas<C extends AnyCanvas>(
  canvas: C,
  {
    id = canvas.name,
    url = `/sanguine/canvas/${encodeURIComponent(canvas.name)}`,
    report = reportError,
    ...others
  }: CanvasOptions = {},
): Promise<LiveCanvas<C>> {
  return openOn(canvas, id, await openTab({ ...{ id, url, report }, ...others }));
}

type Place =
  | { readonly id?: string; readonly url?: undefined }
  | { readonly id: string; readonly url: string | URL };

export type DrawingOptions = Place &
  Omit<CanvasOptions, "id" | "url"> & {
    /** The address of the WebSocket for cursors and unfinished strokes. Without it, nobody sees them. */
    readonly presence?: string | URL;
    /** Hears each change of what the drawing answers. Not before `openDrawing` has resolved. */
    readonly onChange: () => void;
  };

/** Opens a shared drawing before the saved marks arrive, so a page can show when it is offline. */
export async function openDrawing(options: DrawingOptions): Promise<OpenDrawing> {
  if (options.url !== undefined && options.id === undefined) {
    throw new TypeError("A drawing with its own url needs its own id.");
  }

  const { id = Drawing.name, presence, onChange, report, url, ...others } = options;

  if (id.trim() === "") {
    throw new TypeError("The id of a drawing cannot be empty.");
  }

  const address = presence === undefined ? undefined : socketUrl(presence);

  const tab = await openTab({
    ...others,
    id,
    report: report ?? reportError,
    url: url ?? `/sanguine/canvas/${encodeURIComponent(Drawing.name)}`,
  });

  return drawingOn(tab, { onChange, presence: address });
}
