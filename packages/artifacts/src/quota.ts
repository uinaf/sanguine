import { quota as limits } from "./budget.ts";
import type { Files } from "./files.ts";

/** Bytes that one save may still put. */
export type Space = {
  readonly tag: "reserved";
  /** Fails as `put` of the files does. Then its canvas counts the file until the next count. */
  readonly put: (name: string, content: Uint8Array) => Promise<void>;
  /** Gives back what no `put` was called for. */
  readonly release: () => void;
};

/**
 * Not now, and never "refused": the same save can come again. `full`: it needs `needs` bytes, and
 * `left` are left, so a smaller save helps, or more space on the disk. `busy`: other saves of this
 * server are on their way to the disk, and it is enough to wait for them.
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

type Canvas = {
  opening: symbol | undefined;
  used: number;
  running: number;
  failedSinceCount: number;
  readonly names: Set<string>;
  counted: Set<string> | undefined;
};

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
  if (!Number.isSafeInteger(servers) || servers < 1) {
    throw new Error(`"servers" is ${servers}, and it must be the number of servers on this disk`);
  }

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
  let ended = 0;

  function end(canvas: Canvas, bytes: number): void {
    canvas.running -= bytes;
    running -= bytes;
    ended += bytes;
  }

  async function measure(): Promise<(bytes: number) => NoSpace | undefined> {
    const before = ended;
    const disk = await files.space();

    return (bytes) => {
      if (disk === "unknown" || bytes === 0) {
        return undefined;
      }

      const left = disk.free - running - (ended - before) - keptOn(disk.size);

      if (left < bytes) {
        return { tag: "full", what: "disk", needs: bytes, left: Math.max(0, left) };
      }

      return running + bytes > limits.runningBytes ? { tag: "busy" } : undefined;
    };
  }

  async function list(id: string, counted: Set<string>): Promise<number> {
    let used = 0;

    for await (const page of files.list(id)) {
      used += weighAll(page.filter(({ name }) => !counted.has(name)).map(({ size }) => size));
    }

    return used;
  }

  return async (id) => {
    const canvas: Canvas = canvases.get(id) ?? {
      ...{ opening: undefined, used: 0, running: 0, failedSinceCount: 0 },
      ...{ names: new Set(), counted: undefined },
    };

    const opening = Symbol(id);

    canvases.set(id, canvas);
    canvas.opening = opening;

    const isOver = (): boolean => canvas.opening !== opening;

    const forget = (): void => {
      const isUnused = canvas.opening === undefined && canvas.running === 0;

      if (isUnused && canvases.get(id) === canvas) {
        canvases.delete(id);
      }
    };

    const close = (): void => {
      if (!isOver()) {
        canvas.opening = undefined;
        canvas.counted = undefined;
        forget();
      }
    };

    const goOn = (): void => {
      if (isOver()) {
        throw new Error("this opening of the canvas is over");
      }
    };

    async function countFiles(): Promise<void> {
      const { used: usedBefore, running: runningBefore, failedSinceCount } = canvas;
      const counted = new Set(canvas.names);

      canvas.counted = counted;
      canvas.failedSinceCount = 0;

      try {
        const listed = await list(id, counted);

        goOn();

        const changedMeanwhile = canvas.used - usedBefore;

        canvas.used = listed + runningBefore + changedMeanwhile;
      } catch (error) {
        canvas.failedSinceCount += failedSinceCount;

        throw error;
      } finally {
        if (canvas.counted === counted) {
          canvas.counted = undefined;
        }
      }
    }

    let counting: Promise<void> | undefined;

    async function countAfterFailure(): Promise<void> {
      if (counting === undefined && canvas.failedSinceCount > 0) {
        counting = countFiles().finally(() => {
          counting = undefined;
        });
      }

      await counting;
    }

    try {
      await countFiles();
    } catch (error) {
      close();

      throw error;
    }

    return {
      reserve: async (sizes) => {
        const bytes = weighAll(sizes);

        goOn();

        if (canvas.used + bytes > limits.canvasBytes) {
          await countAfterFailure();
        }

        const refuse = await measure();

        goOn();

        const left = limits.canvasBytes - canvas.used;

        if (bytes > 0 && left < bytes) {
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
            canvas.names.add(name);
            canvas.counted?.add(name);

            try {
              await files.put(name, content);
            } catch (error) {
              canvas.failedSinceCount += weight;

              throw error;
            } finally {
              canvas.names.delete(name);
              end(canvas, weight);
              forget();
            }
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
