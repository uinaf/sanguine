import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { test } from "vite-plus/test";
import { readSchema } from "../src/model.ts";
import { emptySize, largeItems, limited, overLimit, pad } from "./limited.ts";
import { rootOf } from "./roots.ts";
import { plainOf, refusalOf } from "./values.ts";

const schema = readSchema(
  readFileSync(resolve(import.meta.dirname, "../../../proto/v1/sanguine.proto"), "utf8"),
);

test("every place where a message has its own limit is in this test", () => {
  const places = schema.messages.flatMap(({ name, maxBytes, root }) =>
    maxBytes === undefined
      ? []
      : [
          ...(root === undefined ? [] : [`${name} in itself`]),
          ...schema.messages
            .filter(({ fields }) =>
              fields.some(({ type }) => type.kind === "message" && type.name === name),
            )
            .map((outer) => `${name} in ${outer.name}`),
        ],
  );

  assert.deepEqual(
    limited.map(({ message, within }) => `${message} in ${within}`).toSorted(),
    places.toSorted(),
  );
});

for (const place of limited) {
  const { message, within, limit, value, tooLong } = place;
  const { encode, recode } = rootOf(place.root);

  test(`${message} in ${within} may have ${limit} bytes and not one more`, () => {
    const room = limit - emptySize(message);
    const full = encode(plainOf(value(pad(room))));
    assert.ok(full.ok, full.ok ? "" : `${full.refusal.reason} ${full.refusal.field}`);
    assert.ok(full.bytes.length >= limit && full.bytes.length < limit + 64);
    const back = recode(full.bytes);
    assert.ok(back.ok, back.ok ? "" : `${back.refusal.reason} at ${back.refusal.at}`);

    assert.deepEqual(refusalOf(encode(plainOf(value(pad(room + 1))))), tooLong);

    const refused = recode(overLimit(place, full.bytes));
    assert.ok(!refused.ok);
    assert.equal(refused.refusal.reason, tooLong.reason);
  });
}

for (const { what, root, limit, value, tooLong } of largeItems) {
  const { encode, recode } = rootOf(root);

  test(`${what} may have ${limit} bytes and not one more`, () => {
    const full = encode(plainOf(value(new Uint8Array(limit))));
    assert.ok(full.ok, full.ok ? "" : `${full.refusal.reason} ${full.refusal.field}`);
    assert.ok(recode(full.bytes).ok);
    const refused = encode(plainOf(value(new Uint8Array(limit + 1))));
    assert.ok(!refused.ok);
    assert.equal(refused.refusal.reason, tooLong);
  });
}
