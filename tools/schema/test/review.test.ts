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
} from "../../../proto/gen/v1.ts";
import { instance, is, number, parse } from "valibot";
import { fill, fullObjects, largestObject, objectSize } from "./entries.ts";
import { atTop, heldAtTop } from "./tree.ts";
import { anyPass } from "./passes.ts";
import { editName, refusalOf } from "./values.ts";

const digest = new Uint8Array(32).fill(7);
const longText = "x".repeat(65_536);

const create = (id: string): Change => ({
  kind: {
    case: "create",
    value: {
      objectId: id,
      type: "card",
      ...atTop,
      fields: [{ name: "body", value: { kind: { case: "text", value: longText } } }],
    },
  },
  seenUpTo: 0,
});

const proposal = (number: number, changes: ReadonlyArray<Change>): Proposal => ({
  sender: { id: "ann" },
  oldestOpenEdit: 1,
  edit: { clientId: "c1", number, digest, changes, run: 0, countsIn: "", ...editName },
  ...anyPass,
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

const throughCodec = (view: View): View => {
  const written = encodeCoreOutput({ kind: { case: "view", value: view } });
  assert.ok(written.ok, written.ok ? "" : `${written.refusal.reason} ${written.refusal.field}`);
  const back = decodeCoreOutput(written.bytes);
  assert.ok(back.ok && back.value.kind.case === "view");

  return back.value.kind.value;
};

const [[, manyFields]] = fullObjects;

for (const [what, object] of [
  ["bytes", largestObject()],
  ["number of fields", { id: "o", type: "t", fields: fill(manyFields), ...heldAtTop }],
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
      writers: [{ id: "a" }],
    };

    assert.partialDeepStrictEqual(throughCodec(view), view);

    const shown: CoreOutput = {
      kind: { case: "shown", value: { objects: [object], more: true, writers: [{ id: "a" }] } },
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
    assert.deepEqual(refusalOf(encodeEditContent({ changes, run: 0, countsIn: "", ...editName })), {
      reason: "message_too_large",
      field: "EditContent",
    });
  });

  assert.ok(alone <= 1_048_576, `the buffer grew to ${alone}`);

  const nested = largestBuffer(() => {
    assert.deepEqual(
      refusalOf(
        encodeCoreInput({
          kind: {
            case: "decide",
            value: { proposals: [proposal(1, changes)], savedAt: 1, heldIds: [] },
          },
        }),
      ),
      { reason: "too_long", field: "Proposal.edit" },
    );
  });

  const timeAndPass = 27;
  assert.ok(nested <= 1_048_576 + timeAndPass, `the buffer grew to ${nested}`);
});

for (const [kind, copy] of [
  ["Uint8Array", (data: Uint8Array): Uint8Array => Uint8Array.from(data)],
  ["Buffer", (data: Uint8Array): Uint8Array => Buffer.from(data)],
] as const) {
  test(`a value read from a ${kind} does not change with it`, () => {
    const written = encodeEdit({
      clientId: "c1",
      number: 1,
      digest,
      changes: [],
      run: 0,
      countsIn: "",
      ...editName,
    });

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
      decided: [],
    },
  },
});

test("a getter that encodes does not disturb the message around it", () => {
  const entry: Entry = {
    format: 5,
    writers: [{ id: "ann" }],
    savedAt: 1,
    kind: {
      case: "edit",
      value: { clientId: "c1", number: 1, digest, oldestOpenEdit: 1, changes: [] },
    },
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
