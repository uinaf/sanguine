import { randomUUID } from "node:crypto";

import { ownAgentOf } from "../src/drawing/agents.ts";
import type { Drawn, openArtists } from "./artists.ts";
import { artists, ownAgents as limits } from "./limits.ts";
import { type Box, readStroke } from "./sketch.ts";

type Options = {
  readonly add: ReturnType<typeof openArtists>["add"];
  readonly mayEnter: (writer: string) => boolean;
};

type Code = {
  readonly code: string;
  ready: boolean;
  view?: Box;
  readonly until: number;
};

type Run = {
  readonly client: string;
  readonly queue: ReturnType<typeof openQueue>;
  picture: number;
  strokes: number;
};

export type Draw = {
  readonly agent: string;
  readonly strokes: string;
  readonly newPicture?: boolean | undefined;
  readonly done?: boolean | undefined;
};

/** Only these fixed texts, never something from the drawing or from other people. */
export type Told = {
  readonly text: string;
  readonly isError: boolean;
  /** The same as data, for a client that runs code on the answer. */
  readonly values?: { readonly agent: string };
};

const no = (text: string): Told => ({ text, isError: true });

const wrongCode = no(
  "This connection does not work. Stop and ask the person to connect OpenCode on the page.",
);

const left = no(
  "This agent is not on the canvas any more: it was done or stopped, or its time was over. Do not try again.",
);

function openQueue() {
  const waiting: Array<Drawn> = [];
  let changed = Promise.withResolvers<void>();
  let isClosed = false;
  let idle: ReturnType<typeof setTimeout> | undefined;

  const wake = () => {
    changed.resolve();
    changed = Promise.withResolvers<void>();
  };

  const close = () => {
    isClosed = true;
    clearTimeout(idle);
    wake();
  };

  const stay = () => {
    clearTimeout(idle);
    idle = setTimeout(close, limits.idleMs);
  };

  return {
    ...{ close, stay, isClosed: () => isClosed },
    push: (drawn: Drawn) => {
      waiting.push(drawn);
      wake();
    },
    async *strokes(): AsyncGenerator<Drawn> {
      while (waiting.length > 0 || !isClosed) {
        const next = waiting.shift();

        if (next === undefined) {
          await changed.promise;
        } else {
          yield next;
        }
      }
    },
  };
}

/**
 * A person can invite a client once it has listed the tools. Only that client can join and draw.
 */
export function openOwnAgents({ add, mayEnter }: Options) {
  const codes = new Map<string, Code>();
  const runs = new Map<string, Run>();

  function take(given: string): readonly [starter: string, code: Code] | undefined {
    const found = [...codes].find(
      ([starter, { code, until, view }]) =>
        view !== undefined && code === given && until > Date.now() && mayEnter(starter),
    );

    if (found !== undefined) {
      codes.delete(found[0]);
    }

    return found;
  }

  return {
    setup(starter: string): string {
      for (const [other, { until }] of codes) {
        if (until <= Date.now()) {
          codes.delete(other);
        }
      }

      const code = randomUUID();
      codes.set(starter, { code, ready: false, until: Date.now() + limits.codeMs });

      return code;
    },
    listed(client: string) {
      for (const entry of codes.values()) {
        if (entry.code === client) {
          entry.ready = true;

          return;
        }
      }
    },
    invite(starter: string, view: Box, code: string): boolean {
      const entry = codes.get(starter);

      if (!entry?.ready || entry.code !== code || entry.view || entry.until <= Date.now()) {
        return false;
      }

      codes.set(starter, { ...entry, view, until: Date.now() + limits.codeMs });

      return true;
    },
    async join(given: string): Promise<Told> {
      const taken = take(given);

      if (taken === undefined || taken[1].view === undefined) {
        return wrongCode;
      }

      const [starter, code] = taken;
      const agent = randomUUID().slice(0, 13);
      const queue = openQueue();
      const placed = Promise.withResolvers<"placed">();

      const adding = add(taken[1].view, starter, () => placed.resolve("placed"), {
        writer: ownAgentOf(starter),
        strokes: (stopped) => {
          runs.set(agent, { client: given, queue, picture: 0, strokes: 0 });
          stopped.addEventListener("abort", () => {
            runs.delete(agent);
            queue.close();
          });

          return queue.strokes();
        },
      });

      const first = await Promise.race([placed.promise, adding]);

      if (first !== "placed") {
        if ("why" in first && first.why === "full") {
          if (!codes.has(starter)) {
            codes.set(starter, code);
          }

          return no(`${artists.most} agents are drawing already. Wait a little, then join again.`);
        }

        return no("The canvas did not answer. Ask the person to reconnect.");
      }

      queue.stay();

      return {
        isError: false,
        values: { agent },
        text: `You are on the canvas, people see your cursor, and it waits for you. Your agent is "${agent}". Call draw NOW with only the one biggest shape. Do not plan the rest: after each call decide only the next 2 to 5 strokes.`,
      };
    },
    draw({ agent, strokes, newPicture, done }: Draw, client: string): Told {
      const run = runs.get(agent);

      if (run === undefined || run.client !== client || run.queue.isClosed()) {
        return left;
      }

      run.queue.stay();

      if (newPicture === true && run.strokes > 0) {
        if (run.picture + 1 >= artists.pictures) {
          run.queue.close();

          return no(`Those were ${artists.pictures} pictures, and this agent is done.`);
        }

        run.picture += 1;
        run.strokes = 0;
      }

      const wrongLines: Array<number> = [];
      const before = run.strokes;
      let tooMany = 0;

      for (const [index, line] of strokes.split("\n").entries()) {
        if (line.trim() !== "") {
          const stroke = line.length <= limits.lineLength ? readStroke(line) : undefined;

          if (stroke === undefined) {
            wrongLines.push(index + 1);
          } else if (run.strokes >= artists.strokes) {
            tooMany += 1;
          } else {
            run.strokes += 1;
            run.queue.push({ picture: run.picture, stroke });
          }
        }
      }

      if (done === true) {
        run.queue.close();
      }

      const taken = run.strokes - before;

      const says = [
        `The pen has ${taken} new strokes. ${artists.strokes - run.strokes} are left in this picture.`,
        wrongLines.length > 0 && `Not a stroke: line ${wrongLines.slice(0, 20).join(", ")}.`,
        tooMany > 0 && `${tooMany} were too many for this picture.`,
        done === true && "The agent leaves when the pen is done.",
      ].filter((each) => each !== false);

      return { text: says.join(" "), isError: taken === 0 && done !== true };
    },
  };
}
