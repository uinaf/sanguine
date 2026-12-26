import type { Core } from "@sanguine.build/core";
import {
  decodeCoreInput,
  encodeCoreInput,
  encodeCoreOutput,
} from "../../../packages/core/gen/core.ts";
import { expect, test } from "vite-plus/test";

import { watchCore } from "../src/core.ts";

const coreOf = (more: ReadonlyArray<boolean>): Core => {
  let page = 0;

  return {
    version: "0",
    step: (input) => {
      const asked = decodeCoreInput(input);

      if (!asked.ok) {
        throw new Error("bad input");
      }

      const kind = asked.value.kind;

      if (kind.case === "load") {
        const said = encodeCoreOutput({ kind: { case: "done", value: {} } });

        if (!said.ok) {
          throw new Error("bad output");
        }

        return said.bytes;
      }

      if (kind.case === "changes") {
        const isMore = more[page] ?? false;
        page += 1;

        const said = encodeCoreOutput({
          kind: {
            case: "changes",
            value: {
              number: 1,
              whole: false,
              objects: [],
              removedIds: [],
              more: isMore,
              writers: [],
            },
          },
        });

        if (!said.ok) {
          throw new Error("bad output");
        }

        return said.bytes;
      }

      throw new Error(`unexpected ${kind.case}`);
    },
  };
};

const call = (kind: Parameters<typeof encodeCoreInput>[0]["kind"]): Uint8Array => {
  const input = encodeCoreInput({ kind });

  if (!input.ok) {
    throw new Error("bad input");
  }

  return input.bytes;
};

test("applied moves only after the last page of changes, after the client's turn", async () => {
  const published: Array<number> = [];

  const core = watchCore(coreOf([true, false]), (loaded) => {
    published.push(loaded);
  });

  core.step(
    call({
      case: "load",
      value: { after: 0, entries: [new Uint8Array([1]), new Uint8Array([2])] },
    }),
  );
  core.step(call({ case: "changes", value: { after: 0, page: 0 } }));
  expect(published).toEqual([]);
  await Promise.resolve();
  expect(published).toEqual([]);

  core.step(call({ case: "changes", value: { after: 0, page: 1 } }));
  expect(published).toEqual([]);
  await Promise.resolve();
  expect(published).toEqual([2]);
});

test("a failed load does not move loaded", async () => {
  const published: Array<number> = [];

  const failing: Core = {
    version: "0",
    step: (input) => {
      const asked = decodeCoreInput(input);

      if (asked.ok && asked.value.kind.case === "load") {
        const fault = encodeCoreOutput({ kind: { case: "fault", value: 1 } });

        if (fault.ok) {
          return fault.bytes;
        }
      }

      return coreOf([false]).step(input);
    },
  };

  const core = watchCore(failing, (loaded) => {
    published.push(loaded);
  });

  core.step(call({ case: "load", value: { after: 0, entries: [new Uint8Array([1])] } }));
  core.step(call({ case: "changes", value: { after: 0, page: 0 } }));
  await Promise.resolve();
  expect(published).toEqual([0]);
});

test("a changes response that the client cannot reconcile does not publish", async () => {
  const published: Array<number> = [];
  const broken = coreOf([false]);

  const core = watchCore(
    {
      version: "0",
      step: (input) => {
        const asked = decodeCoreInput(input);

        if (asked.ok && asked.value.kind.case === "changes") {
          const said = encodeCoreOutput({
            kind: {
              case: "changes",
              value: {
                number: 1,
                whole: false,
                objects: [
                  {
                    id: "a",
                    type: "card",
                    fields: [],
                    place: { parentId: "", order: new Uint8Array([1]), unknown: undefined },
                    placeWriter: 1,
                    point: { x: 1, y: 1, unknown: undefined },
                    pointWriter: 1,
                  },
                ],
                removedIds: [],
                more: false,
                writers: [],
              },
            },
          });

          if (!said.ok) {
            throw new Error("bad output");
          }

          return said.bytes;
        }

        return broken.step(input);
      },
    },
    (loaded) => {
      published.push(loaded);
    },
  );

  core.step(call({ case: "load", value: { after: 0, entries: [new Uint8Array([1])] } }));
  core.step(call({ case: "changes", value: { after: 0, page: 0 } }));
  await Promise.resolve();
  expect(published).toEqual([]);
});
