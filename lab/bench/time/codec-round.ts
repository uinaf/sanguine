import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import { ask, type Core } from "@sanguine.build/core";
import type { Change } from "@sanguine.build/proto/v1";
import { bigint, function_ as callable, instance, object, parse } from "valibot";

import { CouldNotRun, exit, runMain } from "../../../tools/exit.ts";
import { type Kind, kinds, newRandom, type Random } from "../workloads.ts";
import type { CodecBlock } from "./codec-judge.ts";

const pieceEdits = 64;
const warmPieces = 50;
const measuredPieces = 100;
const clients = 8;
const alignment = 16;

const Exports = object({
  memory: instance(WebAssembly.Memory),
  __wasm_call_ctors: callable(),
  blood_alloc: callable(),
  blood_free: callable(),
  sanguine_open: callable(),
  sanguine_step: callable(),
  sanguine_output: callable(),
});

type Case = { kind: Kind; objects: number; group: number };

const cases = [400, 10_000].flatMap((objects) =>
  [1, pieceEdits].flatMap((group) => kinds.map((kind): Case => ({ kind, objects, group }))),
);

const nameOf = ({ kind, objects, group }: Case): string =>
  `${kind.name}, ${objects} objects, ${group === 1 ? "alone" : `group of ${group}`}`;

type Clock = { us: number };

async function openTimedCore(module: WebAssembly.Module, clock: Clock): Promise<Core> {
  const core = parse(Exports, { ...(await WebAssembly.instantiate(module, {})).exports });

  core.__wasm_call_ctors();

  const canvas = parse(bigint(), core.sanguine_open());

  const withBuffer = <T>(size: number, work: (at: number) => T): T => {
    const at = Number(core.blood_alloc(size, alignment)) >>> 0;
    const result = work(at);

    core.blood_free(at, size);

    return result;
  };

  return {
    step: (input) => {
      const size = withBuffer(input.length, (at) => {
        new Uint8Array(core.memory.buffer).set(input, at);

        const start = performance.now();
        const length = Number(core.sanguine_step(canvas, at, input.length)) >>> 0;

        clock.us += (performance.now() - start) * 1000;

        return length;
      });

      return withBuffer(size, (at) => {
        core.sanguine_output(canvas, at, size);

        return new Uint8Array(core.memory.buffer).slice(at, at + size);
      });
    },
  };
}

type Player = {
  readonly play: () => number;
  readonly said: () => string;
};

function newSaver(core: Core, random: Random): (group: ReadonlyArray<Array<Change>>) => void {
  const numbers = Array<number>(clients).fill(0);
  let head = 0;

  return (group) => {
    const proposals = group.map((changes) => {
      const client = random(clients);
      const number = (numbers[client] ?? 0) + 1;

      numbers[client] = number;

      return {
        author: { id: `person-${client}` },
        oldestOpenEdit: number,
        edit: {
          clientId: `00000000-0000-4000-8000-00000000000${client}`,
          number,
          digest: Uint8Array.from({ length: 32 }, () => random(256)),
          changes,
        },
      };
    });

    const decided = ask(core, { case: "decide", value: { proposals } });

    head += group.length;

    const stored = ask(core, { case: "stored", value: { head } });

    if (
      decided.case !== "toStore" ||
      decided.value.entries.length !== group.length ||
      stored.case !== "released"
    ) {
      throw new Error(`the core does not save an edit: ${decided.case}, ${stored.case}`);
    }
  };
}

const change = (name: Kind["name"], random: Random, index: number): Array<Change> =>
  kinds.find((kind) => kind.name === name)?.changes(random, index) ?? [];

async function newPlayer(module: WebAssembly.Module, each: Case): Promise<Player> {
  const { kind, objects, group } = each;
  const random = newRandom();
  const clock = { us: 0 };
  const said = createHash("sha256");
  const core = await openTimedCore(module, clock);

  const save = newSaver(
    {
      step: (input) => {
        const output = core.step(input);

        said.update(output);

        return output;
      },
    },
    random,
  );

  let oldest = 0;
  let next = 0;

  const saveMany = (count: number, make: () => Array<Change>): void => {
    save(Array.from({ length: count }, make));
  };

  const create = (count: number): void => {
    saveMany(count, () => change("create", random, next++));
  };

  const remove = (count: number): void => {
    saveMany(count, () => change("delete", random, oldest++));
  };

  const turn = (): void => {
    if (kind.name === "create") {
      create(group);
    } else if (kind.name === "delete") {
      remove(group);
    } else {
      saveMany(group, () => kind.changes(random, oldest + random(objects)));
    }
  };

  const undo = { create: remove, delete: create, move: undefined, set: undefined, text: undefined };

  for (let made = 0; made < objects; made += 100) {
    create(100);
  }

  return {
    play: () => {
      let us = 0;

      for (let edits = 0; edits < pieceEdits; edits += group) {
        const before = clock.us;

        turn();
        us += clock.us - before;
        undo[kind.name]?.(group);
      }

      return us / pieceEdits;
    },
    said: () => said.copy().digest("hex"),
  };
}

async function playBlock(
  {
    once,
    twice,
    onceFirst,
  }: { once: WebAssembly.Module; twice: WebAssembly.Module; onceFirst: boolean },
  each: Case,
): Promise<CodecBlock> {
  const [outer, inner] = onceFirst ? [once, twice] : [twice, once];

  const seats = await Promise.all(
    [outer, inner, inner, outer].map(async (module) => ({
      player: await newPlayer(module, each),
      us: 0,
    })),
  );

  for (let piece = 0; piece < warmPieces + measuredPieces; piece += 1) {
    for (const seat of piece % 2 === 0 ? seats : seats.toReversed()) {
      const us = seat.player.play();

      seat.us += piece < warmPieces ? 0 : us / measuredPieces;
    }
  }

  if (new Set(seats.map(({ player }) => player.said())).size !== 1) {
    throw new CouldNotRun("the core that does each codec call twice gives other answers");
  }

  const [first = Number.NaN, second = Number.NaN, third = Number.NaN, fourth = Number.NaN] =
    seats.map(({ us }) => us);

  return onceFirst
    ? { once: [first, fourth], twice: [second, third] }
    : { once: [second, third], twice: [first, fourth] };
}

await runMain(async () => {
  const [first, second, order] = process.argv.slice(2);

  if (first === undefined || second === undefined || order === undefined) {
    throw new CouldNotRun("use: codec-round.ts ONCE.wasm TWICE.wasm once-first|twice-first");
  }

  const [once, twice] = await Promise.all([
    WebAssembly.compile(await readFile(first)),
    WebAssembly.compile(await readFile(second)),
  ]);

  const played: Record<string, CodecBlock> = {};

  for (const each of cases) {
    played[nameOf(each)] = await playBlock(
      { once, twice, onceFirst: order === "once-first" },
      each,
    );
  }

  process.stdout.write(`${JSON.stringify(played)}\n`);

  return exit.ok;
});
