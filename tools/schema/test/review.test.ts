import assert from "node:assert/strict";
import { test } from "node:test";
import * as v1 from "../../../proto/gen/v1.ts";
import { fill, fullObjects, largestObject, objectSize } from "./entries.ts";

const digest = new Uint8Array(32).fill(7);
const longText = "x".repeat(65_536);

const create = (id: string): v1.Change => ({
  kind: {
    case: "create",
    value: {
      objectId: id,
      type: "card",
      fields: [{ name: "body", value: { kind: { case: "text", value: longText } } }],
    },
  },
});

const proposal = (number: number, changes: readonly v1.Change[]): v1.Proposal => ({
  author: { id: "ann" },
  oldestOpenEdit: 1,
  edit: { clientId: "c1", number, digest, changes },
});

const preview = (count: number): v1.CoreInput => ({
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
      const made: unknown = Reflect.construct(target, args, newTarget);
      assert.ok(made instanceof original);
      if (typeof args[0] === "number") largest = Math.max(largest, made.length);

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
  assert.ok(v1.encodeCoreInput(preview(500)).ok);
  assert.deepEqual(v1.encodeCoreInput(preview(513)), {
    ok: false,
    refusal: { reason: "too_long", field: "CoreInput.preview" },
  });
});

test("a read names its page", () => {
  const input: v1.CoreInput = {
    kind: { case: "read", value: { copy: v1.StateCopy.confirmed, page: 3 } },
  };
  const written = v1.encodeCoreInput(input);
  assert.ok(written.ok);
  const back = v1.decodeCoreInput(written.bytes);
  assert.ok(back.ok && back.value.kind.case === "read");
  assert.equal(back.value.kind.value.page, 3);
});

const withoutUnknown = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const pageRoom = 4_194_304 - 1024;

const pagesOf = function* (
  count: number,
  itemBytes: number,
  page: (from: number, to: number, more: boolean) => v1.View,
): Generator<v1.View> {
  const perPage = Math.floor(pageRoom / itemBytes);

  for (let from = 0; from < count; from += perPage) {
    const to = Math.min(count, from + perPage);
    yield page(from, to, to < count);
  }
};

const throughCodec = (view: v1.View): v1.View => {
  const written = v1.encodeCoreOutput({ kind: { case: "view", value: view } });
  assert.ok(written.ok, written.ok ? "" : `${written.refusal.reason} ${written.refusal.field}`);
  const back = v1.decodeCoreOutput(written.bytes);
  assert.ok(back.ok && back.value.kind.case === "view");

  return back.value.kind.value;
};

test("4,609 large objects fit in pages", () => {
  const value: v1.Value = { kind: { case: "text", value: longText } };
  const ids: string[] = [];
  let last = true;

  for (const view of pagesOf(4_609, 65_536 + 512, (from, to, more) => ({
    head: 4_609,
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
    Array.from({ length: 4_609 }, (_, index) => `o${index}`),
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
    assert.ok(size <= v1.maxSize.canvasObject && size > v1.maxSize.canvasObject - 260);

    const view: v1.View = {
      head: Number.MAX_SAFE_INTEGER,
      objects: [object],
      deletedIds: [],
      clients: [],
      more: true,
    };
    assert.deepEqual(withoutUnknown(throughCodec(view)), view);

    const shown: v1.CoreOutput = {
      kind: { case: "shown", value: { objects: [object], more: true } },
    };
    const written = v1.encodeCoreOutput(shown);
    assert.ok(written.ok);
    const back = v1.decodeCoreOutput(written.bytes);
    assert.ok(back.ok);
    assert.deepEqual(withoutUnknown(back.value), shown);
  });
}

test("the last entry has an exact position too", () => {
  const load = (after: number): v1.CoreInput => ({
    kind: { case: "load", value: { after, entries: [new Uint8Array(1)] } },
  });
  assert.ok(v1.encodeCoreInput(load(Number.MAX_SAFE_INTEGER - 1)).ok);
  assert.deepEqual(v1.encodeCoreInput(load(Number.MAX_SAFE_INTEGER)), {
    ok: false,
    refusal: { reason: "out_of_range", field: "Entries.entries" },
  });

  const after = [8, 255, 255, 255, 255, 255, 255, 255, 15];
  const data = Uint8Array.from([10, after.length + 3, ...after, 18, 1, 0]);
  assert.deepEqual(v1.decodeCoreInput(data), {
    ok: false,
    refusal: { reason: "out_of_range", at: data.length },
  });
});

test("the writer stops before its buffer passes the limit", () => {
  const changes = Array.from({ length: 1_000 }, (_, index) => create(`o${index}`));
  const alone = largestBuffer(() => {
    assert.deepEqual(v1.encodeEditContent({ changes }), {
      ok: false,
      refusal: { reason: "message_too_large", field: "EditContent" },
    });
  });
  assert.ok(alone <= 1_048_576, `the buffer grew to ${alone}`);

  const nested = largestBuffer(() => {
    assert.deepEqual(
      v1.encodeCoreInput({
        kind: { case: "decide", value: { proposals: [proposal(1, changes)] } },
      }),
      { ok: false, refusal: { reason: "too_long", field: "Proposal.edit" } },
    );
  });
  assert.ok(nested <= 1_048_576, `the buffer grew to ${nested}`);
});

for (const [kind, copy] of [
  ["Uint8Array", (data: Uint8Array): Uint8Array => Uint8Array.from(data)],
  ["Buffer", (data: Uint8Array): Uint8Array => Buffer.from(data)],
] as const) {
  test(`a value read from a ${kind} does not change with it`, () => {
    const written = v1.encodeEdit({ clientId: "c1", number: 1, digest, changes: [] });
    assert.ok(written.ok);
    const input = copy(written.bytes);
    const back = v1.decodeEdit(input);
    assert.ok(back.ok);
    input.fill(0);
    assert.deepEqual(back.value.digest, digest);
  });
}

test("a getter that encodes does not disturb the message around it", () => {
  const entry: v1.Entry = {
    format: 1,
    author: { id: "ann" },
    clientId: "c1",
    editNumber: 1,
    digest,
    changes: [],
  };
  const encodeOne = (): Uint8Array => {
    const written = v1.encodeEntry(entry);
    assert.ok(written.ok);

    return written.bytes;
  };
  const batch = (entries: () => readonly Uint8Array[]): v1.CoreOutput => ({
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
  const ready = encodeOne();
  assert.deepEqual(
    v1.encodeCoreOutput(batch(() => [encodeOne()])),
    v1.encodeCoreOutput(batch(() => [ready])),
  );
});
