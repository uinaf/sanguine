import { randomInt, randomUUID } from "node:crypto";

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
  readonly tester: string;
  readonly view: Box;
  readonly until: number;
};

type Run = {
  readonly tester: string;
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

const letters = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

const no = (text: string): Told => ({ text, isError: true });

const minutes = `${limits.codeMs / 60_000} minutes`;

const wrongCode = no(
  `This code does not work. It is wrong, was used, or is older than ${minutes}. Ask the person for a new one from the page. After ${limits.wrongCodes} wrong codes, none works for ${minutes}.`,
);

const left = no(
  "This agent is not on the canvas any more: it was done or stopped, or its time was over. Do not try again. The person can give you a new code.",
);

function makeCode(): string {
  const all = Array.from({ length: 8 }, () => letters[randomInt(letters.length)]).join("");

  return `${all.slice(0, 4)}-${all.slice(4)}`;
}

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
 * Agents that people bring along. A code from the open page of a person says whose agent it is, and works
 * once. `join` changes it for the name of one run, and `draw` needs that name. On the canvas it is an agent
 * like all others, with the same limits; only its strokes come from outside.
 */
export function openOwnAgents({ add, mayEnter }: Options) {
  const codes = new Map<string, Code>();
  const runs = new Map<string, Run>();
  const wrong = new Map<string, { count: number; readonly until: number }>();

  function mayTry(tester: string): boolean {
    const tries = wrong.get(tester);

    if (tries !== undefined && tries.until <= Date.now()) {
      wrong.delete(tester);
    }

    return (wrong.get(tester)?.count ?? 0) < limits.wrongCodes;
  }

  function take(given: string, tester: string): readonly [starter: string, code: Code] | undefined {
    const plain = given.trim().toUpperCase();

    const found = mayTry(tester)
      ? [...codes].find(
          ([starter, { code, tester: theirs, until }]) =>
            code === plain && theirs === tester && until > Date.now() && mayEnter(starter),
        )
      : undefined;

    if (found === undefined) {
      const tries = wrong.get(tester) ?? { count: 0, until: Date.now() + limits.codeMs };

      tries.count += 1;
      wrong.set(tester, tries);
    } else {
      codes.delete(found[0]);
    }

    return found;
  }

  return {
    invite(starter: string, tester: string, view: Box): string {
      const code = makeCode();

      codes.set(starter, { code, tester, view, until: Date.now() + limits.codeMs });

      return code;
    },
    async join(given: string, tester: string): Promise<Told> {
      const taken = take(given, tester);

      if (taken === undefined) {
        return wrongCode;
      }

      const [starter, code] = taken;
      const agent = randomUUID().slice(0, 13);
      const queue = openQueue();
      const placed = Promise.withResolvers<"placed">();

      const adding = add(code.view, starter, () => placed.resolve("placed"), {
        writer: ownAgentOf(starter),
        strokes: (stopped) => {
          runs.set(agent, { tester, queue, picture: 0, strokes: 0 });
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

          return no(
            `${artists.most} agents are drawing already. Wait a little, then join with the newest code from the page.`,
          );
        }

        return no("The canvas did not answer. Ask the person for a new code.");
      }

      queue.stay();

      return {
        isError: false,
        values: { agent },
        text: `You are on the canvas, people see your cursor, and it waits for you. Your agent is "${agent}". Call draw NOW with only the one biggest shape. Do not plan the rest: after each call decide only the next 2 to 5 strokes.`,
      };
    },
    draw({ agent, strokes, newPicture, done }: Draw, tester: string): Told {
      const run = runs.get(agent);

      if (run === undefined || run.tester !== tester || run.queue.isClosed()) {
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
