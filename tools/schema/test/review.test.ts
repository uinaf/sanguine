import assert from "node:assert/strict";
import { test } from "vite-plus/test";
import {
  type CoreInput,
  type CoreOutput,
  decodeCoreInput,
  decodeCoreOutput,
  encodeCoreInput,
  encodeCoreOutput,
  type Proposal,
  StateCopy,
  type View,
} from "../../../packages/core/gen/core.ts";
import {
  type Change,
  decodeEdit,
  encodeEdit,
  encodeEditContent,
  encodeEntry,
  type Entry,
  maxSize,
  type Value,
} from "../../../proto/gen/v1.ts";
import { instance, is, number, parse } from "valibot";
import { fill, fullObjects, largestObject, objectSize } from "./entries.ts";
import { refusalOf } from "./values.ts";

const digest = new Uint8Array(32).fill(7);
const longText = "x".repeat(65_536);

const create = (id: string): Change => ({
  kind: {
    case: "create",
    value: {
      objectId: id,
      type: "card",
      fields: [{ name: "body", value: { kind: { case: "text", value: longText } } }],
    },
  },
});

const proposal = (number: number, changes: ReadonlyArray<Change>): Proposal => ({
  author: { id: "ann" },
  oldestOpenEdit: 1,
  edit: { clientId: "c1", number, digest, changes },
});

const preview = (count: number): CoreInput => ({
  kind: {
    case: "preview",
    value: {
      proposals: Array.from({ length: count }, (_, index) =>
        proposal(index + 1, [create(`o${index}`)]),
      ),
    },
  },
});

const largestBuffer = (work: () => void): number => {
  const original = globalThis.Uint8Array;
  let largest = 0;

  globalThis.Uint8Array = new Proxy(original, {
    construct(target, args, newTarget) {
      const made = parse(instance(original), Reflect.construct(target, args, newTarget));

      if (is(number(), args[0])) {
        largest = Math.max(largest, made.length);
      }

      return made;
    },
  });

  try {
    work();
  } finally {
    globalThis.Uint8Array = original;
  }

  return largest;
};

test("a preview of 513 large new objects is refused by its own limit", () => {
  assert.ok(encodeCoreInput(preview(500)).ok);
  assert.deepEqual(refusalOf(encodeCoreInput(preview(513))), {
    reason: "too_long",
    field: "CoreInput.preview",
  });
});

test("a read names its page", () => {
  const input: CoreInput = {
    kind: { case: "read", value: { copy: StateCopy.confirmed, page: 3 } },
  };

  const written = encodeCoreInput(input);
  assert.ok(written.ok);
  const back = decodeCoreInput(written.bytes);
  assert.ok(back.ok && back.value.kind.case === "read");
  assert.equal(back.value.kind.value.page, 3);
});

const pageRoom = 4_194_304 - 1024;

const pagesOf = function* (
  count: number,
  itemBytes: number,
  page: (from: number, to: number, more: boolean) => View,
): Generator<View> {
  const perPage = Math.floor(pageRoom / itemBytes);

  for (let from = 0; from < count; from += perPage) {
    const to = Math.min(count, from + perPage);
    yield page(from, to, to < count);
  }
};

const throughCodec = (view: View): View => {
  const written = encodeCoreOutput({ kind: { case: "view", value: view } });
  assert.ok(written.ok, written.ok ? "" : `${written.refusal.reason} ${written.refusal.field}`);
  const back = decodeCoreOutput(written.bytes);
  assert.ok(back.ok && back.value.kind.case === "view");

  return back.value.kind.value;
};

test("4,609 large objects fit in pages", () => {
  const value: Value = { kind: { case: "text", value: longText } };
  const ids: Array<string> = [];
  let last = true;

  for (const view of pagesOf(4609, 65_536 + 512, (from, to, more) => ({
    head: 4609,
    objects: Array.from({ length: to - from }, (_, index) => ({
      id: `o${from + index}`,
      type: "card",
      fields: [{ name: "body", value, writer: { id: "ann" } }],
    })),
    deletedIds: [],
    clients: [],
    more,
  }))) {
    const read = throughCodec(view);
    ids.push(...read.objects.map(({ id }) => id));
    last = read.more;
  }

  assert.equal(last, false);
  assert.deepEqual(
    ids,
    Array.from({ length: 4609 }, (_, index) => `o${index}`),
  );
});

test("one client with 1,000,001 settled numbers fits in pages", () => {
  let next = 1;

  for (const view of pagesOf(1_000_001, 64, (from, to, more) => ({
    head: 1_000_001,
    objects: [],
    deletedIds: [],
    clients: [
      {
        clientId: "c1",
        floor: 1,
        settled: Array.from({ length: to - from }, (_, index) => ({
          number: from + index + 1,
          digest,
          outcome: { case: "saved", value: { position: from + index + 1 } } as const,
        })),
      },
    ],
    more,
  }))) {
    for (const client of throughCodec(view).clients) {
      assert.equal(client.floor, 1);

      for (const { number } of client.settled) {
        assert.equal(number, next);
        next += 1;
      }
    }
  }

  assert.equal(next, 1_000_002);
});

const [[, manyFields]] = fullObjects;

for (const [what, object] of [
  ["bytes", largestObject()],
  ["number of fields", { id: "o", type: "t", fields: fill(manyFields) }],
] as const) {
  test(`the largest object by ${what} fits in one page`, () => {
    const size = objectSize(object.id, object.type, object.fields);
    assert.ok(size <= maxSize.canvasObject && size > maxSize.canvasObject - 260);

    const view: View = {
      head: Number.MAX_SAFE_INTEGER,
      objects: [object],
      deletedIds: [],
      clients: [],
      more: true,
    };

    assert.partialDeepStrictEqual(throughCodec(view), view);

    const shown: CoreOutput = {
      kind: { case: "shown", value: { objects: [object], more: true } },
    };

    const written = encodeCoreOutput(shown);
    assert.ok(written.ok);
    const back = decodeCoreOutput(written.bytes);
    assert.ok(back.ok);
    assert.partialDeepStrictEqual(back.value, shown);
  });
}

const load = (after: number): CoreInput => ({
  kind: { case: "load", value: { after, entries: [new Uint8Array(1)] } },
});

test("the last entry has an exact position too", () => {
  assert.ok(encodeCoreInput(load(Number.MAX_SAFE_INTEGER - 1)).ok);
  assert.deepEqual(refusalOf(encodeCoreInput(load(Number.MAX_SAFE_INTEGER))), {
    reason: "out_of_range",
    field: "Entries.entries",
  });

  const after = [8, 255, 255, 255, 255, 255, 255, 255, 15];
  const data = Uint8Array.from([10, after.length + 3, ...after, 18, 1, 0]);
  assert.deepEqual(refusalOf(decodeCoreInput(data)), { reason: "out_of_range", at: data.length });
});

test("the writer stops before its buffer passes the limit", () => {
  const changes = Array.from({ length: 1000 }, (_, index) => create(`o${index}`));

  const alone = largestBuffer(() => {
    assert.deepEqual(refusalOf(encodeEditContent({ changes })), {
      reason: "message_too_large",
      field: "EditContent",
    });
  });

  assert.ok(alone <= 1_048_576, `the buffer grew to ${alone}`);

  const nested = largestBuffer(() => {
    assert.deepEqual(
      refusalOf(
        encodeCoreInput({
          kind: { case: "decide", value: { proposals: [proposal(1, changes)] } },
        }),
      ),
      { reason: "too_long", field: "Proposal.edit" },
    );
  });

  assert.ok(nested <= 1_048_576, `the buffer grew to ${nested}`);
});

for (const [kind, copy] of [
  ["Uint8Array", (data: Uint8Array): Uint8Array => Uint8Array.from(data)],
  ["Buffer", (data: Uint8Array): Uint8Array => Buffer.from(data)],
] as const) {
  test(`a value read from a ${kind} does not change with it`, () => {
    const written = encodeEdit({ clientId: "c1", number: 1, digest, changes: [] });
    assert.ok(written.ok);
    const input = copy(written.bytes);
    const back = decodeEdit(input);
    assert.ok(back.ok);
    input.fill(0);
    assert.deepEqual(back.value.digest, digest);
  });
}

const batch = (entries: () => ReadonlyArray<Uint8Array>): CoreOutput => ({
  kind: {
    case: "toStore",
    value: {
      expectedHead: 7,
      get entries() {
        return entries();
      },
    },
  },
});

test("a getter that encodes does not disturb the message around it", () => {
  const entry: Entry = {
    format: 1,
    author: { id: "ann" },
    clientId: "c1",
    editNumber: 1,
    digest,
    changes: [],
  };

  const encodeOne = (): Uint8Array => {
    const written = encodeEntry(entry);
    assert.ok(written.ok);

    return written.bytes;
  };

  const ready = encodeOne();
  assert.deepEqual(
    encodeCoreOutput(batch(() => [encodeOne()])),
    encodeCoreOutput(batch(() => [ready])),
  );
});
