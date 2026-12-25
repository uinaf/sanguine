import { readFile } from "node:fs/promises";
import { Session } from "node:inspector/promises";
import { join } from "node:path";

import { ask, type Core, openCore } from "@sanguine.build/core";
import type { Change } from "@sanguine.build/proto/v1";
import { bigint, function_ as callable, instance, object, parse } from "valibot";

import { CouldNotRun, exit, runMain } from "../../../tools/exit.ts";
import { type Kind, kinds, newRandom, type Random } from "../workloads.ts";
import type { CodecBlock } from "./codec-blocks.ts";
import { type Case, cases, pieceEdits } from "./codec-cases.ts";
import { requireNames } from "./codec-names.ts";
import { isCodec, messageTypes, shareOfCodec } from "./codec-profile.ts";
import { namesOf } from "./wasm-code.ts";

const warmPieces = 50;
const timedPieces = 100;
const profiledUs = 200_000;
const sampleEveryUs = 50;
const seats = 2;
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

type Clock = { us: number };

async function openTimedCore(module: WebAssembly.Module, clock: Clock): Promise<Core> {
  const { version } = await openCore(module);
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
    version,
    step: (input) => {
      const size = withBuffer(input.length, (at) => {
        new Uint8Array(core.memory.buffer).set(input, at);

        const start = performance.now();
        const length = Number(core.sanguine_step(canvas, at, input.length)) >>> 0;

        clock.us += (performance.now() - start) * 1000;

        return length;
      });

      return withBuffer(size, (at) => {
        const start = performance.now();

        core.sanguine_output(canvas, at, size);
        clock.us += (performance.now() - start) * 1000;

        return new Uint8Array(core.memory.buffer).slice(at, at + size);
      });
    },
  };
}

type Play = () => number;

function newSaver(core: Core, random: Random): (group: ReadonlyArray<Array<Change>>) => void {
  const numbers = Array<number>(clients).fill(0);
  let head = 0;

  return (group) => {
    const proposals = group.map((changes) => {
      const client = random(clients);
      const number = (numbers[client] ?? 0) + 1;

      numbers[client] = number;

      return {
        sender: { id: `person-${client}` },
        oldestOpenEdit: number,
        edit: {
          clientId: `00000000-0000-4000-8000-00000000000${client}`,
          number,
          digest: Uint8Array.from({ length: 32 }, () => random(256)),
          changes,
          run: 0,
        },
      };
    });

    const decided = ask(core, { case: "decide", value: { proposals, savedAt: 1 } });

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

const usual =
  (name: Kind["name"]): Kind["changes"] =>
  (random, index) =>
    kinds.find((kind) => kind.name === name)?.changes(random, index) ?? [];

const [usualCreate, usualDelete] = [usual("create"), usual("delete")];

async function newPlayer(module: WebAssembly.Module, each: Case): Promise<Play> {
  const { kind, changes, objects, group } = each;
  const random = newRandom();
  const clock = { us: 0 };
  const core = await openTimedCore(module, clock);

  const save = newSaver(core, random);

  let oldest = 0;
  let next = 0;

  const saveMany = (count: number, make: () => Array<Change>): void => {
    save(Array.from({ length: count }, make));
  };

  const create = (count: number, make = usualCreate): void => {
    saveMany(count, () => make(random, next++));
  };

  const remove = (count: number): void => {
    saveMany(count, () => usualDelete(random, oldest++));
  };

  const timedEdits = (): void => {
    if (kind === "create") {
      create(group, changes);
    } else if (kind === "delete") {
      remove(group);
    } else {
      saveMany(group, () => changes(random, oldest + random(objects)));
    }
  };

  const undo = { create: remove, delete: create, move: undefined, set: undefined, text: undefined };

  for (let made = 0; made < objects; made += 100) {
    create(100);
  }

  return () => {
    let us = 0;

    for (let edits = 0; edits < pieceEdits; edits += group) {
      const before = clock.us;

      timedEdits();
      us += clock.us - before;
      undo[kind]?.(group);
    }

    return us / pieceEdits;
  };
}

const playMany = (play: Play, pieces: number): number =>
  Array.from({ length: pieces }, play).reduce((sum, us) => sum + us, 0) / pieces;

async function playBlock(
  module: WebAssembly.Module,
  each: Case,
  { session, messages }: { session: Session; messages: ReadonlySet<string> },
): Promise<CodecBlock> {
  const players = await Promise.all(
    Array.from({ length: seats }, async () => ({
      ...{ play: await newPlayer(module, each), core: 0, share: 0 },
    })),
  );

  for (const { play } of players) {
    playMany(play, warmPieces);
  }

  for (let piece = 0; piece < timedPieces; piece += 1) {
    for (const player of piece % 2 === 0 ? players : players.toReversed()) {
      player.core += player.play() / timedPieces;
    }
  }

  for (const player of players) {
    await session.post("Profiler.start");

    let us = 0;

    while (us < profiledUs) {
      us += player.play() * pieceEdits;
    }

    const { profile } = await session.post("Profiler.stop");

    player.share = shareOfCodec(profile, { timed: "timedEdits", messages }).share;
  }

  const [first, second] = players;

  if (first === undefined || second === undefined) {
    throw new CouldNotRun("a block needs two canvases");
  }

  return { core: [first.core, second.core], share: [first.share, second.share] };
}

const readBlood = async (...names: ReadonlyArray<string>): Promise<string> =>
  (await Promise.all(names.map((name) => readFile(join("blood", name), "utf8")))).join("\n");

await runMain(async () => {
  const [file] = process.argv.slice(2);

  if (file === undefined) {
    throw new CouldNotRun("use: codec-round.ts NAMED_CORE.wasm");
  }

  const module = await WebAssembly.compile(await readFile(file));
  const core = ["core", "decide", "document", "load", "state", "view"];

  const messages = messageTypes(
    await readBlood("schema/v1.blood", "schema/core.blood"),
    await readBlood(...core.map((name) => `core/${name}.blood`)),
  );

  requireNames(
    namesOf(module),
    cases.map(({ kind }) => kind),
    (name) => isCodec(name, messages),
  );

  const session = new Session();
  const played: Record<string, CodecBlock> = {};

  session.connect();
  await session.post("Profiler.enable");
  await session.post("Profiler.setSamplingInterval", { interval: sampleEveryUs });

  for (const each of cases) {
    played[each.name] = await playBlock(module, each, { session, messages });
  }

  session.disconnect();
  process.stdout.write(`${JSON.stringify(played)}\n`);

  return exit.ok;
});
