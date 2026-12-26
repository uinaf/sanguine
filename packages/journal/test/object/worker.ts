import {
  args,
  array,
  custom,
  function_,
  instance,
  number,
  parse,
  pipe,
  returnsAsync,
  string,
  tupleWithRest,
  union,
  unknown,
} from "valibot";

import type { Step } from "../../../testing/src/steps.ts";
import { type ObjectStorage, openObjectClients, openObjectJournal } from "../../src/object.ts";
import { pack, Question, unpack, type Value } from "./wire.ts";

type Id = { readonly name?: string };

type Namespace = {
  idFromName: (name: string) => Id;
  get: (id: Id) => { fetch: (request: Request) => Promise<Response> };
};

const Call = pipe(
  function_(),
  args(tupleWithRest([], unknown())),
  returnsAsync(custom<Value>(() => true)),
);

const Values = array(union([string(), number(), instance(Uint8Array)]));

const longWait = 2e10;

function waitForTheKill(step: Step): never {
  // oxlint-disable-next-line no-console -- Nothing else reaches the test while the object is busy.
  console.log(`dies ${step}`);

  for (let turn = 0; turn < longWait; turn += 1) {
    Math.sqrt(turn);
  }

  throw new Error(`nobody killed the object ${step}`);
}

function mortal(storage: ObjectStorage, last: Step | undefined): ObjectStorage {
  const reach = (step: Step): void => {
    if (step === last) {
      waitForTheKill(step);
    }
  };

  return {
    sql: storage.sql,
    get: (key) => storage.get(key),
    put: (key, value) => storage.put(key, value),
    sync: () => storage.sync(),
    transactionSync: (work) => {
      reach("before the lock");

      return storage.transactionSync(() => {
        reach("with the lock");

        const done = work();

        reach("after the entries");

        return done;
      });
    },
  };
}

export class Store {
  readonly #storage: ObjectStorage;

  constructor({ storage }: { storage: ObjectStorage }) {
    this.#storage = storage;
  }

  async fetch(request: Request): Promise<Response> {
    const { target, call, rounds, dieAt } = parse(Question, unpack(await request.text()));
    const answers: Array<Value> = [];

    try {
      const storage = mortal(this.#storage, dieAt);
      const journal = openObjectJournal(storage, () => "history");

      const calls = new Map(
        Object.entries(target === "journal" ? journal : openObjectClients(storage)),
      );

      for (const given of rounds) {
        if (target === "sql") {
          storage.sql.exec(call, ...parse(Values, given));
          await storage.sync();
        } else {
          answers.push(await parse(Call, calls.get(call))(...given));
        }
      }
    } catch (error) {
      return new Response(String(error), { status: 500 });
    }

    if (dieAt === "after the commit") {
      waitForTheKill(dieAt);
    }

    return new Response(pack(answers));
  }
}

export default {
  fetch: (request: Request, { STORE }: { STORE: Namespace }): Promise<Response> =>
    STORE.get(STORE.idFromName(new URL(request.url).pathname)).fetch(request),
};
