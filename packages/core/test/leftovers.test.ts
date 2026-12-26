import { type Change, decodeEntry, encodeEntry } from "@sanguine.build/proto/v1";
import { bigint, function_ as callable, instance, object, parse } from "valibot";
import { expect, test } from "vite-plus/test";

import { readBuilt } from "../../../tools/built.ts";
import {
  type CoreInputKind,
  decodeCoreOutput,
  encodeCoreInput,
  encodeCoreOutput,
} from "../gen/core.ts";
import { type Core, openCore } from "../src/core.ts";
import { create, decide, dropped, edit, preview, read, remove, set, stored } from "./words.ts";

const module = await WebAssembly.compile(await readBuilt("core"));
const large = "large ".repeat(300);
const huge = "huge ".repeat(13_000);

const bytesOf = (kind: CoreInputKind): Uint8Array => {
  const input = encodeCoreInput({ kind });

  if (!input.ok) {
    throw new Error(input.refusal.reason);
  }

  return input.bytes;
};

const isSame = (one: Uint8Array, other: ReturnType<typeof encodeEntry>): boolean =>
  other.ok && Buffer.compare(one, other.bytes) === 0;

const compareWithOtherCodec = (output: Uint8Array): string => {
  const read = decodeCoreOutput(output);

  if (!read.ok) {
    return `unreadable: ${read.refusal.reason}`;
  }

  const { kind } = read.value;

  const strange = (kind.case === "toStore" ? kind.value.entries : []).filter((entry) => {
    const stands = decodeEntry(entry);

    return !stands.ok || !isSame(entry, encodeEntry(stands.value));
  });

  return strange.length === 0 && isSame(output, encodeCoreOutput(read.value))
    ? kind.case
    : `${kind.case} with other bytes in it`;
};

const give = (core: Core, ...inputs: ReadonlyArray<Uint8Array>) =>
  inputs.map((input) => core.step(input));

const saved = ["toStore", "released"];

const save = (name: string, text: string, head: number) => [
  bytesOf(decide(edit(name, "ann", [create(name, { text })]))),
  bytesOf(stored(head)),
];

test.for([
  ["one that keeps its room", large],
  ["one that is too large to keep its room", huge],
])("a small answer after %s holds nothing of it", async ([, text = ""]) => {
  const core = await openCore(module);
  const before = give(core, ...save("A1/x", text, 1));
  const after = give(core, ...save("A2/x", "a", 2));

  expect([...before, ...after].map(compareWithOtherCodec)).toEqual([...saved, ...saved]);
  expect(Math.min(...before.map(({ length }) => length))).toBeGreaterThan(large.length);
  expect(Math.max(...after.map(({ length }) => length))).toBeLessThan(500);
});

test("an answer after a refused edit holds nothing of the one before it", async () => {
  const core = await openCore(module);
  const refused = bytesOf(decide(edit("A2/x", "ann", [set("none", "text", large)])));
  const outputs = give(core, ...save("A1/x", large, 1), refused, ...save("A3/x", "a", 2));

  expect(outputs.map(compareWithOtherCodec)).toEqual([...saved, "released", ...saved]);
  expect(outputs.slice(2).every(({ length }) => length < 500)).toBe(true);
});

test("an answer after a fault or a dropped group holds nothing of the one before it", async () => {
  const core = await openCore(module);
  const [group = new Uint8Array()] = save("A1/x", large, 1);
  const drop = bytesOf(dropped(1, "tooLarge"));
  const outputs = give(core, group, group, drop, Uint8Array.of(255), ...save("A2/x", "a", 1));

  expect(outputs.map(compareWithOtherCodec)).toEqual([
    ...["toStore", "fault", "released", "fault"],
    ...saved,
  ]);
  expect(outputs.slice(1).every(({ length }) => length < 500)).toBe(true);
});

const Calls = object({
  memory: instance(WebAssembly.Memory),
  __wasm_call_ctors: callable(),
  blood_alloc: callable(),
  blood_free: callable(),
  sanguine_open: callable(),
  sanguine_step: callable(),
  sanguine_output: callable(),
});

const canvases = 200;

const keptSize = 4096;

async function playIn(
  count: number,
  inputs: ReadonlyArray<Uint8Array>,
  see: (memory: number) => void,
): Promise<void> {
  const { exports } = await WebAssembly.instantiate(module, {});
  const core = parse(Calls, { ...exports });

  const withRoom = (size: number, use: (at: number) => number): number => {
    const at = Number(core.blood_alloc(size, 16)) >>> 0;
    const result = use(at);

    core.blood_free(at, size);

    return result;
  };

  core.__wasm_call_ctors();

  for (let index = 0; index < count; index += 1) {
    const canvas = parse(bigint(), core.sanguine_open());

    for (const input of inputs) {
      const size = withRoom(input.length, (at) => {
        new Uint8Array(core.memory.buffer).set(input, at);

        return Number(core.sanguine_step(canvas, at, input.length));
      });

      withRoom(size, (at) => {
        core.sanguine_output(canvas, at, size);

        return size;
      });
      see(core.memory.buffer.byteLength);
    }
  }
}

async function memoryAfter(...inputs: ReadonlyArray<Uint8Array>): Promise<number> {
  let last = 0;

  await playIn(canvases, inputs, (memory) => {
    last = memory;
  });

  return last;
}

async function memoryAfterEach(...inputs: ReadonlyArray<Uint8Array>): Promise<Array<number>> {
  const sizes: Array<number> = [];

  await playIn(1, inputs, (memory) => {
    sizes.push(memory);
  });

  return sizes;
}

test.for([
  ["a large answer", huge],
  ["an answer that needs a little more than it may keep", "a".repeat(keptSize - 200)],
])("a canvas gives the room of %s back", async ([, text = ""]) => {
  const drop = bytesOf(dropped(1, "tooLarge"));
  const unreadable = Uint8Array.of(255);
  const [group = new Uint8Array()] = save("A1/x", text, 1);
  const [small = new Uint8Array()] = save("A1/x", "a", 1);
  const least = await memoryAfter(small, drop, unreadable);
  const most = await memoryAfter(group, drop, unreadable);
  const kibPerCanvas = Math.round((most - least) / canvases / 1024);

  expect(kibPerCanvas > keptSize / 1024 ? "keeps more than 4 KiB" : "gives it back").toBe(
    "gives it back",
  );
});

test("a client with one settled number takes less than 400 bytes", async () => {
  const [groups, size] = [40, 250];

  const [first = 0, ...rest] = await memoryAfterEach(
    bytesOf(decide()),
    ...Array.from({ length: groups }, (_, group) =>
      bytesOf(
        decide(
          ...Array.from({ length: size }, (_unused, at) => {
            const { edit: asked, ...proposal } = edit("A1/x", "ann", []);
            const clientId = `client-${group * size + at}`.padEnd(22, "-");

            return { ...proposal, edit: { ...asked, clientId } };
          }),
        ),
      ),
    ),
  );

  const bytes = ((rest.at(-1) ?? 0) - first) / (groups * size);

  expect(bytes < 400 ? "takes less" : "takes 400 bytes or more").toBe("takes less");
});

test("a writer whose last field has a new writer leaves nothing behind", async () => {
  const count = 6000;

  const sizes = await memoryAfterEach(
    ...save("A1/x", "a", 1),
    ...Array.from({ length: count }, (_, at) => {
      const number = at + 2;
      const author = String(at).padStart(64, "p");

      return [
        bytesOf(decide(edit(`A${number}/x`, author, [set("A1/x", "text", at)], number))),
        bytesOf(stored(number)),
      ];
    }).flat(),
  );

  const kib = ((sizes.at(-1) ?? 0) - (sizes[200] ?? 0)) / 1024;

  expect(kib < 128 ? "nothing" : "128 KiB or more").toBe("nothing");
});

test("a refused edit leaves its author nowhere, also on an object that its group changed", async () => {
  const [groups, size] = [40, 250];

  const sizes = await memoryAfterEach(
    ...save("A1/x", "a", 1),
    ...Array.from({ length: groups }, (_, group) => {
      const saved = edit(`B${group + 1}/y`, "ann", [set("A1/x", "text", group)], group + 1);

      const refused = Array.from({ length: size }, (_unused, at) => {
        const number = group * (size + 1) + at + 1;
        const changes = [set("A1/x", "text", "b"), set("none", "text", "b")];

        return edit(`C${number}/z`, String(number).padStart(64, "p"), changes, number);
      });

      const last = (group + 1) * (size + 1);
      const forgets = edit(`C${last}/z`, "ann", [set("A1/x", "text", group)], last);

      return [bytesOf(decide(saved, ...refused, forgets)), bytesOf(stored(2 * group + 3))];
    }).flat(),
  );

  const kib = ((sizes.at(-1) ?? 0) - (sizes[10] ?? 0)) / 1024;

  expect(kib < 128 ? "nothing" : "128 KiB or more").toBe("nothing");
});

test("a reading takes room for one page of deleted ids, not for all of them", async () => {
  const [groups, size] = [300, 1000];

  const make = Array.from({ length: groups }, (_, group) => {
    const number = group + 1;

    const changes = Array.from({ length: size }, (_unused, index) => {
      const id = `${number}-${index}`.padEnd(36, "-");

      return [create(id), remove(id)];
    }).flat();

    return [bytesOf(decide(edit(`A${number}/x`, "ann", changes, number))), bytesOf(stored(number))];
  }).flat();

  const pages = Array.from({ length: 6 }, (_, page) => bytesOf(read("confirmed", page)));
  const sizes = await memoryAfterEach(...make, ...pages);
  const mib = ((sizes.at(-1) ?? 0) - (sizes[make.length - 1] ?? 0)) / 2 ** 20;

  expect(mib < 16 ? "takes less" : "takes 16 MiB or more").toBe("takes less");
});

test("a core that trapped gives no answer any more, not even the last one", async () => {
  const { exports } = await WebAssembly.instantiate(module, {});
  const core = parse(Calls, { ...exports });

  core.__wasm_call_ctors();

  const canvas = parse(bigint(), core.sanguine_open());
  const at = Number(core.blood_alloc(1024, 16));
  const length = Number(core.sanguine_step(canvas, at, 0));

  expect(() => core.sanguine_output(canvas, at, length + 1)).toThrow(WebAssembly.RuntimeError);
  expect(() => core.sanguine_output(canvas, at, length)).toThrow(WebAssembly.RuntimeError);
  expect(() => core.sanguine_step(canvas, at, 0)).toThrow(WebAssembly.RuntimeError);
});

test("the next preview takes the room of the one before it", async () => {
  const cards = Array.from({ length: 40 }, (_, at) => `card ${at}`);
  const canvas = cards.flatMap((id, at) => write(at + 1, [create(id, { x: 0, y: huge })]));
  const open = cards.map((id, at) => edit(`B${at + 1}/x`, "ben", [set(id, "x", 1)]));

  const sizes = await memoryAfterEach(
    ...canvas,
    ...Array.from({ length: 3 }, () => bytesOf(preview(...open))),
  );

  const [first = 0, ...next] = sizes.slice(canvas.length);
  const grownKiB = (Math.max(...next) - first) / 1024;

  expect(first - (sizes[canvas.length - 1] ?? 0)).toBeGreaterThan(2 ** 20);
  expect(grownKiB < 256 ? "the same room" : `${grownKiB} KiB more`).toBe("the same room");
});

const write = (at: number, changes: ReadonlyArray<Change>): Array<Uint8Array> => [
  bytesOf(decide(edit(`A${at}/x`, "ann", changes, at))),
  bytesOf(stored(at)),
];

test("a core gives a snapshot of 8 MB without holding it, also while edits go on", async () => {
  const [groups, cards] = [200, 40];
  const ids = Array.from({ length: groups * cards }, (_, at) => `card ${at}`);

  const canvas = Array.from({ length: groups }, (_, group) =>
    write(
      group + 1,
      ids
        .slice(group * cards, (group + 1) * cards)
        .map((id) => create(id, { x: 0, y: "y".repeat(1000) })),
    ),
  ).flat();

  const reading = Array.from({ length: 34 }, (_, part) => [
    bytesOf({ case: "snapshot", value: { part } }),
    ...write(
      groups + part + 1,
      ids.filter((_id, at) => at % 100 === part).map((id) => set(id, "x", part)),
    ),
  ]).flat();

  const sizes = await memoryAfterEach(...canvas, ...reading);
  const before = sizes[canvas.length - 1] ?? 0;
  const grownMiB = ((sizes.at(-1) ?? 0) - before) / 2 ** 20;

  expect(grownMiB < 3 ? "less than 3 MiB more" : `${grownMiB} MiB more`).toBe(
    "less than 3 MiB more",
  );
});
