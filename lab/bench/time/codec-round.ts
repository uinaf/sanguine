import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { ask, type Core, openCore } from "@sanguine.build/core";
import type { Change } from "@sanguine.build/proto/v1";

import { exit, runMain } from "../../../tools/exit.ts";
import { type Kind, kinds, newRandom, type Random } from "../workloads.ts";

const measuredEdits = 6400;
const clients = 8;
const module = await WebAssembly.compile(
  await readFile(join(import.meta.dirname, "../../../blood/dist/core.wasm")),
);

type Case = { kind: Kind; objects: number; group: number };

const cases = [400, 10_000].flatMap((objects) =>
  [1, 64].flatMap((group) => kinds.map((kind): Case => ({ kind, objects, group }))),
);

const nameOf = ({ kind, objects, group }: Case): string =>
  `${kind.name}, ${objects} objects, ${group === 1 ? "alone" : `group of ${group}`}`;

const [create, remove] = ["create", "delete"].map((wanted) => {
  const kind = kinds.find(({ name }) => name === wanted);

  if (kind === undefined) {
    throw new Error(`the workloads have no "${wanted}"`);
  }

  return kind;
});

/** Decides and stores edits in a core, and adds up the time inside it. */
class Canvas {
  readonly #core: Core;
  readonly #random: Random;
  readonly #said = createHash("sha256");
  readonly #numbers = Array<number>(clients).fill(0);
  #head = 0;
  us = 0;

  constructor(core: Core, random: Random) {
    this.#core = {
      step: (input) => {
        const start = performance.now();
        const output = core.step(input);

        this.us += (performance.now() - start) * 1000;
        this.#said.update(output);

        return output;
      },
    };
    this.#random = random;
  }

  save(group: ReadonlyArray<Array<Change>>): void {
    const proposals = group.map((changes) => {
      const client = this.#random(clients);
      const number = (this.#numbers[client] ?? 0) + 1;

      this.#numbers[client] = number;

      return {
        author: { id: `person-${client}` },
        oldestOpenEdit: number,
        edit: {
          clientId: `00000000-0000-4000-8000-00000000000${client}`,
          number,
          digest: Uint8Array.from({ length: 32 }, () => this.#random(256)),
          changes,
        },
      };
    });

    const decided = ask(this.#core, { case: "decide", value: { proposals } });

    this.#head += group.length;

    const stored = ask(this.#core, { case: "stored", value: { head: this.#head } });

    if (
      decided.case !== "toStore" ||
      decided.value.entries.length !== group.length ||
      stored.case !== "released"
    ) {
      throw new Error(`the core does not save an edit: ${decided.case}, ${stored.case}`);
    }
  }

  said(): string {
    return this.#said.digest("hex");
  }
}

async function play({ kind, objects, group }: Case): Promise<{ us: number; said: string }> {
  const random = newRandom();
  const canvas = new Canvas(await openCore(module), random);
  let oldest = 0;
  let next = 0;

  const grow = (length: number) => {
    canvas.save(Array.from({ length }, () => create?.changes(random, next++) ?? []));
  };

  const shrink = (length: number) => {
    canvas.save(Array.from({ length }, () => remove?.changes(random, oldest++) ?? []));
  };

  for (let made = 0; made < objects; made += 100) {
    grow(100);
  }

  let us = 0;

  for (let edits = 0; edits < measuredEdits; edits += group) {
    const before = canvas.us;

    if (kind === create) {
      grow(group);
    } else if (kind === remove) {
      shrink(group);
    } else {
      canvas.save(
        Array.from({ length: group }, () => kind.changes(random, oldest + random(objects))),
      );
    }

    us += canvas.us - before;

    if (kind === create) {
      shrink(group);
    } else if (kind === remove) {
      grow(group);
    }
  }

  return { us: us / measuredEdits, said: canvas.said() };
}

/** The first run of each case warms the compiler up and does not count. */
await runMain(async () => {
  const said = createHash("sha256");
  const us: Record<string, number> = {};

  for (const each of cases) {
    await play(each);

    const played = await play(each);

    us[nameOf(each)] = played.us;
    said.update(played.said);
  }

  process.stdout.write(`${JSON.stringify({ us, said: said.digest("hex") })}\n`);

  return exit.ok;
});
