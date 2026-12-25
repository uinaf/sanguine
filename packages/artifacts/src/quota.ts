import { quota as limits } from "./budget.ts";
import type { Files } from "./files.ts";

/** Bytes that one save may still put. */
export type Space = {
  readonly tag: "reserved";
  /** Fails as `put` of the files does. Then its bytes stay reserved, because it can still land. */
  readonly put: (name: string, content: Uint8Array) => Promise<void>;
  /** Gives back what no `put` was called for. */
  readonly release: () => void;
};

/**
 * Not now, and never "refused": the same save can come again. It needs `needs` bytes, and `left` are
 * left. A smaller save helps in both cases. On a full disk the host can also make space. `busy` ends
 * by itself, when other saves of this server are done.
 */
export type NoSpace =
  | {
      readonly tag: "full";
      readonly what: "canvas" | "disk";
      readonly needs: number;
      readonly left: number;
    }
  | { readonly tag: "busy" };

export type Host = {
  /** How many servers put files on this disk. */
  readonly servers?: number;
  /** Hears once, at the start, when the disk has no space for any file. */
  readonly tell: (problem: string) => void;
};

export type CanvasSpace = {
  /** For all new files of a save at once. */
  readonly reserve: (sizes: ReadonlyArray<number>) => Promise<Space | NoSpace>;
  readonly close: () => void;
};

type Canvas = { opening: symbol | undefined; used: number; running: number; failed: number };

export const weigh = (size: number): number =>
  Math.max(1, Math.ceil(size / limits.block)) * limits.block;

const weighAll = (sizes: ReadonlyArray<number>): number =>
  sizes.reduce((sum, size) => sum + weigh(size), 0);

const inMebibytes = (bytes: number): string => `${Math.floor(bytes / 1024 / 1024)} MiB`;

/**
 * One for each place of files in a process. Two processes do not see what the other reserves. The
 * result opens a canvas: it ends an earlier opening of the same canvas, and lists the files.
 */
export async function openQuota(
  files: Files,
  { servers = limits.servers, tell }: Host,
): Promise<(canvas: string) => Promise<CanvasSpace>> {
  const keptOn = (size: number): number =>
    Math.max(
      limits.freeBytes,
      size * limits.freeShare,
      limits.editBytes + servers * limits.runningBytes,
    );

  const atStart = await files.space();

  if (atStart !== "unknown" && atStart.free <= keptOn(atStart.size)) {
    tell(
      `no file of an artifact can be saved: the disk has ${inMebibytes(atStart.free)} free, and ${inMebibytes(keptOn(atStart.size))} must stay free with ${servers} servers`,
    );
  }

  const canvases = new Map<string, Canvas>();
  let running = 0;
  let failed = 0;
  let ended = 0;

  function end(canvas: Canvas, bytes: number): void {
    canvas.running -= bytes;
    running -= bytes;
    ended += bytes;
  }

  function fail(canvas: Canvas, bytes: number): void {
    canvas.running -= bytes;
    running -= bytes;
    canvas.failed += bytes;
    failed += bytes;
  }

  async function measure(): Promise<(bytes: number) => NoSpace | undefined> {
    const before = ended;
    const disk = await files.space();

    return (bytes) => {
      if (disk === "unknown" || bytes === 0) {
        return undefined;
      }

      const left = disk.free - running - failed - (ended - before) - keptOn(disk.size);

      if (left < bytes) {
        return { tag: "full", what: "disk", needs: bytes, left: Math.max(0, left) };
      }

      return running + bytes > limits.runningBytes ? { tag: "busy" } : undefined;
    };
  }

  async function count(id: string): Promise<number> {
    let used = 0;

    for await (const page of files.list(id)) {
      used += weighAll(page.map(({ size }) => size));
    }

    return used;
  }

  return async (id) => {
    const canvas = canvases.get(id) ?? { opening: undefined, used: 0, running: 0, failed: 0 };
    const opening = Symbol(id);
    const { running: runningBefore, failed: failedBefore } = canvas;

    canvases.set(id, canvas);
    canvas.opening = opening;
    canvas.failed = 0;

    const forget = (): void => {
      if (canvas.opening === undefined && canvas.running === 0 && canvas.failed === 0) {
        canvases.delete(id);
      }
    };

    const close = (): void => {
      if (canvas.opening === opening) {
        canvas.opening = undefined;
        forget();
      }
    };

    try {
      canvas.used = (await count(id)) + runningBefore;
    } catch (error) {
      canvas.failed += failedBefore;
      close();

      throw error;
    }

    failed -= failedBefore;
    ended += failedBefore;

    return {
      reserve: async (sizes) => {
        const bytes = weighAll(sizes);
        const refuse = await measure();

        if (canvas.opening !== opening) {
          throw new Error("this opening of the canvas is over");
        }

        const left = limits.canvasBytes - canvas.used;

        if (left < bytes) {
          return { tag: "full", what: "canvas", needs: bytes, left: Math.max(0, left) };
        }

        const refusal = refuse(bytes);

        if (refusal !== undefined) {
          return refusal;
        }

        let unused = bytes;

        canvas.used += bytes;
        canvas.running += bytes;
        running += bytes;

        return {
          tag: "reserved",
          put: async (name, content) => {
            const weight = weigh(content.length);

            if (weight > unused) {
              throw new Error(`${unused} bytes are reserved, and this file needs ${weight}`);
            }

            unused -= weight;

            try {
              await files.put(name, content);
            } catch (error) {
              fail(canvas, weight);

              throw error;
            }

            end(canvas, weight);
            forget();
          },
          release: () => {
            canvas.used -= unused;
            end(canvas, unused);
            unused = 0;
            forget();
          },
        };
      },
      close,
    };
  };
}
