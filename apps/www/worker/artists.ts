import { presenceLimits } from "@sanguine.build/client/drawing";
import { object, parseJson, pipe, safeParse, string } from "valibot";

import { heart, wings } from "../src/art.ts";
import { agentNames } from "../src/drawing/agents.ts";
import type { OpenedDrawing as WholeDrawing } from "./drawing-client.ts";
import { pausedMs } from "../src/drawing/limits.ts";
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

/** `picture` counts up with each new picture. */
export type Drawn = { readonly picture: number; readonly stroke: PenStroke };

type Own = {
  readonly writer: string;
  readonly strokes: (stopped: AbortSignal) => AsyncIterable<Drawn>;
};

type Why = "done" | "stopped" | "alone" | "unsaved" | "failed";

type Added =
  | { readonly writer: string; readonly over: Promise<Why> }
  | { readonly why: "full" | "tooMany" | "failed" };

type Artist = {
  readonly places: ReadonlyArray<Box>;
  readonly leave: () => Promise<Why>;
  readonly starter: string;
  pausedUntil: number;
};

type Sample = {
  readonly at: Point;
  readonly stroke: string | null;
  readonly color: PenStroke["color"];
  readonly trail: ReadonlyArray<Point>;
};

const Joined = pipe(string(), parseJson(), object({ joined: string() }));

const letters = "ABCDEFGHJKLMNOPRSTUVWZ";
const waitingMs = 15;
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

function openPen(join: Options["join"], writer: string, isPaused: () => boolean) {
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
      const paused = isPaused();

      stream.receive(
        JSON.stringify({
          ...{ connection, elapsed: Date.now() - opened },
          sample: { ...sample, paused },
        }),
      );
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
  let paidUntil = 0;

  let ahead:
    | { stop: AbortController; strokes: ReturnType<typeof readAhead<PenStroke>> }
    | undefined;

  function mayAsk(): boolean {
    const now = Date.now();
    const next = Math.max(now, paidUntil) + limits.nextMs;

    if (next > now + limits.atOnce * limits.nextMs) {
      return false;
    }

    paidUntil = next;

    return true;
  }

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

  function prepare(): void {
    if (ahead !== undefined || !hasPeople()) {
      return;
    }

    const stop = new AbortController();
    const mine = { stop, strokes: readAhead(ask(nextLetter(), stop.signal)) };

    ahead = mine;
    mine.strokes.reading.catch((cause: unknown) => {
      if (ahead === mine) {
        ahead = undefined;
        report(new Error("no picture could be prepared", { cause }));
      }
    });
  }

  async function* firstPicture(stopped: AbortSignal) {
    const taken = ahead;

    if (taken === undefined) {
      yield* ask(nextLetter(), stopped);

      return;
    }

    ahead = undefined;
    stopped.addEventListener("abort", () => taken.stop.abort(), { once: true });

    let hasBegun = false;

    while (!stopped.aborted && !taken.strokes.isOver()) {
      const stroke = taken.strokes.next();

      if (stroke === undefined) {
        await sleep(waitingMs, stopped);
      } else {
        hasBegun = true;
        yield stroke;
      }
    }

    if (hasBegun || stopped.aborted) {
      await taken.strokes.reading;
    } else {
      yield* ask(nextLetter(), stopped);
    }
  }

  async function* strokesOf(stopped: AbortSignal): AsyncGenerator<Drawn> {
    for (let picture = 0; picture < limits.pictures && !stopped.aborted; picture += 1) {
      for await (const stroke of picture === 0
        ? firstPicture(stopped)
        : ask(nextLetter(), stopped)) {
        yield { picture, stroke };
      }
    }
  }

  async function work(
    writer: string,
    view: Box,
    stopped: AbortSignal,
    placed: (space: Box) => void,
    begun: () => void,
    isPaused: () => boolean,
    source: (stopped: AbortSignal) => AsyncIterable<Drawn>,
  ): Promise<Why> {
    const pen = openPen(join, writer, isPaused);
    let drawing: OpenedDrawing | undefined;
    let lastSeen = Date.now();
    const unsaved = new Set<Promise<void>>();
    let at: Point = [view.x + view.width / 2, view.y + view.height / 2];
    let hasFailed = false;

    const rest = (color: PenStroke["color"] = "white") =>
      pen.show({ at, stroke: null, color, trail: [] });

    async function holdStill(show: () => void): Promise<number> {
      const start = Date.now();

      while (isPaused() && !stopped.aborted && !isAlone()) {
        show();
        await sleep(presenceLimits.sampleMs, stopped);
      }

      return Date.now() - start;
    }

    async function move(way: ReadonlyArray<Point>, ms: number, show: (passed: number) => void) {
      const lengths = way.map((point, index) => distance(way[index - 1] ?? point, point));
      const length = lengths.reduce((sum, each) => sum + each, 0);
      let start = Date.now();
      let index = 1;

      for (let share = 0; share < 1 && !stopped.aborted;) {
        start += await holdStill(() => show(index));
        await sleep(presenceLimits.sampleMs, stopped);
        share = Math.min(1, (Date.now() - start) / ms);

        let left = length * share;

        index = 1;

        while (index < way.length - 1 && left > (lengths[index] ?? 0)) {
          left -= lengths[index] ?? 0;
          index += 1;
        }

        const [from, to] = [way[index - 1] ?? at, way[index] ?? at];
        const part = Math.min(1, left / (lengths[index] || 1));

        at = [from[0] + (to[0] - from[0]) * part, from[1] + (to[1] - from[1]) * part];
        show(index);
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
        (passed) => {
          const trail = [...way.slice(0, passed), at].slice(-presenceLimits.maxPoints);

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
      function findPlace(): Box {
        const drawn = to.list(Stroke).flatMap(({ ink }) => {
          const read = inkOf({ ink });

          return read === undefined ? [] : [boxOfInk(read)];
        });

        const others = [...working.values()].flatMap(({ places }) => places);
        const found = findSpace(view, [...art, ...drawn, ...others], Math.random);

        placed(found);

        return found;
      }

      let space = findPlace();
      let current = 0;
      let hasDrawn = false;

      const middle: Point = [space.x + space.width / 2, space.y + space.height / 2];

      await move([at, middle], limits.flyMs, () => rest());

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

        if (next.picture !== current) {
          current = next.picture;
          space = findPlace();
        }

        if (!hasDrawn) {
          hasDrawn = true;
          begun();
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

      return hasDrawn ? "done" : "failed";
    }

    const strokes = readAhead(source(stopped));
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
    prepare,
    add: async (
      view: Box,
      starter: string,
      tellPlace: (space: Box) => void = () => {},
      own?: Own,
    ): Promise<Added> => {
      if (working.size >= limits.most) {
        return { why: "full" };
      }

      if (own === undefined && !mayAsk()) {
        return { why: "tooMany" };
      }

      const names = new Set([...working.keys()].map((writer) => writer.split("-")[0]));
      const name = oneOf(agentNames.filter((each) => !names.has(each))) ?? agentNames[0];
      const writer = own?.writer ?? `${name}-${crypto.randomUUID().slice(0, 6)}`;
      const stop = new AbortController();
      const started = Promise.withResolvers<"started">();
      const places: Array<Box> = [];

      const over = work(
        writer,
        view,
        stop.signal,
        (found) => {
          places.push(found);
          tellPlace(found);
        },
        () => started.resolve("started"),
        () => (working.get(writer)?.pausedUntil ?? 0) > Date.now(),
        own?.strokes ?? strokesOf,
      )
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
        ...{ starter, places, pausedUntil: 0 },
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
    pause(writer: string, starter: string, isPaused: boolean): boolean {
      const agent = working.get(writer);

      if (agent?.starter !== starter) {
        return false;
      }

      agent.pausedUntil = isPaused ? Date.now() + pausedMs : 0;

      return true;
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
