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

export type Full = { readonly tag: "full"; readonly what: "canvas" | "disk" };

export type CanvasSpace = {
  /** For all new files of a save at once. */
  readonly reserve: (sizes: ReadonlyArray<number>) => Promise<Space | Full>;
  readonly close: () => void;
};

type Opening = { state: "open" | "closed" | "counted"; unsure: number };

const weigh = (size: number): number => Math.max(size, limits.smallestFile);

const weighAll = (sizes: ReadonlyArray<number>): number =>
  sizes.reduce((sum, size) => sum + weigh(size), 0);

/**
 * One for each place of files in a process. Two processes do not see what the other reserves. The
 * result opens a canvas: it lists the files, and ends an earlier opening of the same canvas.
 */
export function openQuota(files: Files): (canvas: string) => Promise<CanvasSpace> {
  const openings = new Map<string, Opening>();
  let promised = 0;
  let settled = 0;

  function settle(bytes: number): void {
    promised -= bytes;
    settled += bytes;
  }

  async function measure(): Promise<() => number> {
    const before = settled;
    const disk = await files.space();

    return () =>
      disk === "unknown"
        ? Number.POSITIVE_INFINITY
        : disk.free -
          Math.max(limits.freeBytes, disk.size * limits.freeShare) -
          promised -
          (settled - before);
  }

  return async (canvas) => {
    const opening: Opening = { state: "open", unsure: 0 };
    let used = 0;

    for await (const page of files.list(canvas)) {
      used += weighAll(page.map(({ size }) => size));
    }

    const earlier = openings.get(canvas);

    if (earlier !== undefined) {
      earlier.state = "counted";
      settle(earlier.unsure);
    }

    openings.set(canvas, opening);

    const forget = (): void => {
      if (opening.state === "closed" && opening.unsure === 0) {
        openings.delete(canvas);
      }
    };

    const put = async (name: string, content: Uint8Array): Promise<void> => {
      const weight = weigh(content.length);

      opening.unsure += weight;
      await files.put(name, content);

      if (opening.state !== "counted") {
        opening.unsure -= weight;
        settle(weight);
        forget();
      }
    };

    return {
      reserve: async (sizes) => {
        const bytes = weighAll(sizes);
        const left = await measure();

        if (opening.state !== "open") {
          throw new Error("this opening of the canvas is over");
        }

        if (used + bytes > limits.canvasBytes) {
          return { tag: "full", what: "canvas" };
        }

        if (bytes > 0 && left() < bytes) {
          return { tag: "full", what: "disk" };
        }

        let unused = bytes;

        used += bytes;
        promised += bytes;

        return {
          tag: "reserved",
          put: async (name, content) => {
            const weight = weigh(content.length);

            if (weight > unused) {
              throw new Error(`${unused} bytes are reserved, and this file needs ${weight}`);
            }

            unused -= weight;
            await put(name, content);
          },
          release: () => {
            used -= unused;
            settle(unused);
            unused = 0;
          },
        };
      },
      close: () => {
        if (opening.state === "open") {
          opening.state = "closed";
          forget();
        }
      },
    };
  };
}
