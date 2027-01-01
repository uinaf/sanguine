import { presenceLimits } from "@sanguine.build/client/drawing";
import { object, parseJson, pipe, safeParse, string } from "valibot";

import { heart, wings } from "../src/art.ts";
import { agentNames } from "../src/drawing/agents.ts";
import type { OpenedDrawing as WholeDrawing } from "./drawing-client.ts";
import { Stroke } from "./drawing.ts";
import { artists as limits } from "./limits.ts";
import { boxOfInk, inkOf } from "./marks-page.ts";
import type { openPresence } from "./presence.ts";
import { type Box, findSpace, type PenStroke, placeStroke, type Point } from "./sketch.ts";

type OpenedDrawing = Pick<WholeDrawing, "loaded" | "list" | "edit" | typeof Symbol.asyncDispose>;

type Options = {
  readonly openDrawing: (writer: string) => Promise<OpenedDrawing>;
  readonly join: ReturnType<typeof openPresence>;
  readonly ask: (letter: string, stopped: AbortSignal) => AsyncIterable<PenStroke>;
  readonly hasPeople: () => boolean;
  readonly report: (error: Error) => void;
};

type Why = "done" | "stopped" | "alone" | "unsaved" | "failed";

type Added =
  | { readonly writer: string; readonly over: Promise<Why> }
  | { readonly why: "full" | "failed" };

type Artist = {
  readonly space: () => Box | undefined;
  readonly leave: () => Promise<Why>;
  readonly starter: string;
};

type Sample = {
  readonly at: Point;
  readonly stroke: string | null;
  readonly color: PenStroke["color"];
  readonly trail: ReadonlyArray<Point>;
};

const Joined = pipe(string(), parseJson(), object({ joined: string() }));

const letters = "ABCDEFGHJKLMNOPRSTUVWZ";
const waitingMs = 50;
const never = new AbortController().signal;

const art = [...heart, ...wings].map(boxOfInk);

const between = (least: number, most: number, value: number): number =>
  Math.min(most, Math.max(least, value));

const distance = ([x, y]: Point, [otherX, otherY]: Point): number =>
  Math.hypot(otherX - x, otherY - y);

const oneOf = <Each>(all: ArrayLike<Each>): Each | undefined =>
  all[Math.floor(Math.random() * all.length)];

const sleep = (ms: number, stopped: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      stopped.removeEventListener("abort", done);
      resolve();
    };

    const timer = setTimeout(done, ms);

    stopped.addEventListener("abort", done);
  });

const aborted = (stopped: AbortSignal): Promise<undefined> =>
  new Promise((resolve) => {
    if (stopped.aborted) {
      resolve(undefined);
    }

    stopped.addEventListener("abort", () => resolve(undefined), { once: true });
  });

function readAhead<Each>(source: AsyncIterable<Each>) {
  const ready: Array<Each> = [];
  let isOver = false;

  const reading = (async () => {
    try {
      for await (const each of source) {
        ready.push(each);
      }
    } finally {
      isOver = true;
    }
  })();

  reading.catch(() => {});

  return { next: () => ready.shift(), isOver: () => isOver && ready.length === 0, reading };
}

function openPen(join: Options["join"], writer: string) {
  const opened = Date.now();
  let connection: string | undefined;

  const stream = join(writer, (text) => {
    const { success, output } = safeParse(Joined, text);

    if (success) {
      connection = output.joined;
    }

    return true;
  });

  return {
    show: (sample: Sample): void => {
      stream.receive(JSON.stringify({ connection, elapsed: Date.now() - opened, sample }));
    },
    leave: stream.leave,
  };
}

/**
 * Agents that draw on the canvas. Each one has its own name and its own connection to the room, so the
 * room treats it as one more writer. A model decides what it draws, and the answer of the model can only
 * become pen strokes. They end with this object: what they saved stays.
 */
export function openArtists({ openDrawing, join, ask, hasPeople, report }: Options) {
  const working = new Map<string, Artist>();
  const unused = new Set<string>();

  function nextLetter(): string {
    if (unused.size === 0) {
      for (const each of letters) {
        unused.add(each);
      }
    }

    const letter = oneOf([...unused]) ?? "B";

    unused.delete(letter);

    return letter;
  }

  async function* strokesOf(stopped: AbortSignal) {
    for (let picture = 0; picture < limits.pictures && !stopped.aborted; picture += 1) {
      for await (const stroke of ask(nextLetter(), stopped)) {
        yield { picture, stroke };
      }
    }
  }

  async function work(
    writer: string,
    view: Box,
    stopped: AbortSignal,
    begun: (space: Box) => void,
  ): Promise<Why> {
    const pen = openPen(join, writer);
    let drawing: OpenedDrawing | undefined;
    let lastSeen = Date.now();
    const unsaved = new Set<Promise<void>>();
    let at: Point = [view.x + view.width / 2, view.y + view.height / 2];
    let hasFailed = false;

    const rest = (color: PenStroke["color"] = "white") =>
      pen.show({ at, stroke: null, color, trail: [] });

    async function move(way: ReadonlyArray<Point>, ms: number, show: (to: number) => void) {
      const lengths = way.map((point, index) => distance(way[index - 1] ?? point, point));
      const length = lengths.reduce((sum, each) => sum + each, 0);
      const start = Date.now();

      for (let share = 0; share < 1 && !stopped.aborted;) {
        await sleep(presenceLimits.sampleMs, stopped);
        share = Math.min(1, (Date.now() - start) / ms);

        let left = length * share;
        let index = 1;

        while (index < way.length - 1 && left > (lengths[index] ?? 0)) {
          left -= lengths[index] ?? 0;
          index += 1;
        }

        at = way[share === 1 ? way.length - 1 : index] ?? at;
        show(share === 1 ? way.length : index + 1);
      }
    }

    function save(to: OpenedDrawing, ink: string): void {
      const saving = to.edit(Stroke.create({ ink })).then(({ status }) => {
        hasFailed ||= status !== "saved";
      });

      const one = saving.catch((cause: unknown) => {
        hasFailed = true;
        report(new Error("an agent could not save a stroke", { cause }));
      });

      unsaved.add(one);
      void one.finally(() => unsaved.delete(one));
    }

    async function draw(to: OpenedDrawing, stroke: PenStroke, space: Box): Promise<void> {
      const { path, way } = placeStroke(stroke, space);
      const [first = at] = way;
      const { color } = stroke;
      const speed = space.width * limits.penSpeed;
      const length = way.reduce((sum, point, i) => sum + distance(way[i - 1] ?? point, point), 0);
      const jump = (distance(at, first) / speed) * 500;

      const id = crypto.randomUUID();

      await move([at, first], between(limits.leastMoveMs, limits.mostMoveMs, jump), () =>
        rest(color),
      );
      await move(
        way,
        between(limits.leastStrokeMs, limits.mostStrokeMs, (length / speed) * 1000),
        (to) => {
          const trail = way.slice(0, to).slice(-presenceLimits.maxPoints);

          pen.show({ at, stroke: id, color, trail });
        },
      );

      if (!stopped.aborted) {
        save(to, JSON.stringify({ d: path, x: 0, y: 0, color, width: 4, stroke: id }));
      }
    }

    async function savedAll(): Promise<void> {
      await Promise.race([Promise.all(unsaved), sleep(limits.lastSaveMs, never)]);
    }

    function isAlone(): boolean {
      if (hasPeople()) {
        lastSeen = Date.now();
      }

      return Date.now() - lastSeen > limits.aloneMs;
    }

    async function drawAll(to: OpenedDrawing): Promise<Why> {
      let space: Box | undefined;
      let current = -1;

      while (!stopped.aborted && !hasFailed && !strokes.isOver()) {
        if (isAlone()) {
          return "alone";
        }

        const next = strokes.next();

        if (next === undefined) {
          rest();
          await sleep(waitingMs, stopped);
          continue;
        }

        if (space === undefined || next.picture !== current) {
          const drawn = to.list(Stroke).flatMap(({ ink }) => {
            const read = inkOf({ ink });

            return read === undefined ? [] : [boxOfInk(read)];
          });

          const others = [...working.values()].flatMap(({ space: theirs }) => theirs() ?? []);

          current = next.picture;
          space = findSpace(view, [...art, ...drawn, ...others], Math.random);
          begun(space);
        }

        await draw(to, next.stroke, space);

        if (unsaved.size >= limits.unsaved) {
          await Promise.race([...unsaved, aborted(stopped)]);
        }
      }

      await Promise.race([savedAll(), aborted(stopped)]);

      if (stopped.aborted) {
        return "stopped";
      }

      if (hasFailed || unsaved.size > 0) {
        return "unsaved";
      }

      await strokes.reading;

      return space === undefined ? "failed" : "done";
    }

    const strokes = readAhead(strokesOf(stopped));
    const opening = openDrawing(writer);
    const late = sleep(limits.startMs, stopped);

    rest();

    try {
      const opened = await Promise.race([opening, late]);

      if (opened === undefined) {
        void opening.then((late) => late[Symbol.asyncDispose]()).catch(() => {});

        return stopped.aborted ? "stopped" : "failed";
      }

      drawing = opened;

      const isLoaded = await Promise.race([drawing.loaded.then(() => true), late]);

      if (isLoaded !== true) {
        return stopped.aborted ? "stopped" : "failed";
      }

      return await drawAll(drawing);
    } finally {
      pen.leave();
      await savedAll();
      await drawing?.[Symbol.asyncDispose]();
    }
  }

  return {
    add: async (view: Box, starter: string): Promise<Added> => {
      if (working.size >= limits.most) {
        return { why: "full" };
      }

      const names = new Set([...working.keys()].map((writer) => writer.split("-")[0]));
      const name = oneOf(agentNames.filter((each) => !names.has(each))) ?? agentNames[0];
      const writer = `${name}-${crypto.randomUUID().slice(0, 6)}`;
      const stop = new AbortController();
      const started = Promise.withResolvers<"started">();
      let space: Box | undefined;

      const over = work(writer, view, stop.signal, (found) => {
        space = found;
        started.resolve("started");
      })
        .catch((cause: unknown): Why => {
          if (stop.signal.aborted) {
            return "stopped";
          }

          report(new Error("an agent had to leave", { cause }));

          return "failed";
        })
        .finally(() => {
          clearTimeout(latest);
          stop.abort();
          working.delete(writer);
        });

      const latest = setTimeout(() => stop.abort(), limits.stayMs);

      working.set(writer, {
        starter,
        space: () => space,
        leave: () => {
          stop.abort();

          return over;
        },
      });

      const first = await Promise.race([started.promise, over]);

      return first === "started" ? { writer, over } : { why: "failed" };
    },
    stop: async (writer: string): Promise<void> => {
      await working.get(writer)?.leave();
    },
    stopAllOf(starter: string): void {
      for (const agent of working.values()) {
        if (agent.starter === starter) {
          void agent.leave();
        }
      }
    },
  };
}
