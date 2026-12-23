import type { Picture } from "@sanguine.build/client";
import {
  type AnswerOutcome,
  type CanvasObject,
  type Change,
  encodeEntry,
  encodeServerMessage,
  RefusalReason,
  type ServerMessageKind,
  type StoredChange,
} from "@sanguine.build/proto/v1";
import { expect, test } from "vite-plus/test";

import { newJudge, type Watched } from "../src/judge.ts";
import { newRun } from "../src/stage.ts";
import { changesOf } from "../src/tab.ts";
import type { What } from "../src/verdict.ts";

type State = ReturnType<NonNullable<ReturnType<Watched["client"]>>["edit"]>;

const text = (value: string) => ({ kind: { case: "text", value } }) as const;
const Ann = { id: "Ann" };

const card = (name: string, mark: string, writer = Ann): CanvasObject => ({
  ...{ id: name, type: "card" },
  fields: ["mark", "place"].map((field) => ({ name: field, value: text(mark), writer })),
});

const stored = (changes: ReadonlyArray<Change>): Array<StoredChange> =>
  changes.map(({ kind }): StoredChange => {
    switch (kind.case) {
      case "create":
        return { kind: { case: "created", value: kind.value } };
      case "setField":
        return { kind: { case: "fieldSet", value: { ...kind.value, replaced: text("") } } };
      case "delete":
        return {
          kind: { case: "deleted", value: { object: card(kind.value.objectId, "edit 1") } },
        };
      default:
        throw new Error("a change of an unknown kind");
    }
  });

/** One page, one log and a judge. Nothing of the product runs. */
function court() {
  const run = newRun(
    { seed: 1, calm: true, tabs: 1, servers: 1, last: 1, lasts: 1, steps: [] },
    new Map(),
    { keepLines: false, isLenient: false },
  );

  const log: Array<Uint8Array> = [];
  const states = new Map<number, State>();
  let picture: Picture = { connection: "live", objects: [], open: [] };

  const judge = newJudge({
    ...{ stage: run.stage, canvas: "canvas", isExplained: () => false },
    disk: {
      open: () => {
        throw new Error("the judge only reads");
      },
      read: (after) => log.slice(after),
      close: () => {},
    },
    tabs: new Map([
      [
        1,
        {
          client: () => ({ picture: () => picture, edit: (number) => states.get(number) }),
          kept: () => undefined,
        },
      ],
    ]),
  });

  judge.opens(1);

  return {
    judge,
    log,
    trouble: run.trouble,
    /** Ann makes an edit, and the page takes it. */
    asks: (number: number, act: Parameters<typeof changesOf>[0], on = 1) => {
      judge.asks(1, number, changesOf(act, on, number));
      judge.takes(number, number);
      states.set(number, { state: "sent" });
    },
    stores: (number: number, act: Parameters<typeof changesOf>[0], on = 1) => {
      const entry = encodeEntry({
        ...{ format: 1, author: Ann, clientId: "id", editNumber: number },
        digest: new Uint8Array(32),
        changes: stored(changesOf(act, on, number)),
      });

      if (!entry.ok) {
        throw new Error("the case has a wrong entry");
      }

      log.push(entry.bytes);
    },
    says: (number: number, state: State) => {
      states.set(number, state);
    },
    shows: (...objects: ReadonlyArray<CanvasObject>) => {
      picture = { ...picture, objects };
    },
    goesOffline: () => {
      picture = { ...picture, connection: "offline" };
    },
    hears: (kind: ServerMessageKind) => {
      const message = encodeServerMessage({ kind });

      if (!message.ok) {
        throw new Error("the case has a wrong message");
      }

      judge.left({ tab: 1, line: "line", server: "server", bytes: message.bytes });
    },
  };
}

type Court = ReturnType<typeof court>;

const saved = (position: number): State => ({ state: "saved", position });
const refused = (): State => ({ state: "refused" });

function keepsOne({ asks, stores, says, shows, judge }: Court): void {
  asks(1, "create");
  stores(1, "create");
  says(1, saved(1));
  shows(card("card 1", "edit 1"));
  judge.look();
}

const answer = (outcome: AnswerOutcome): ServerMessageKind => ({
  case: "answer",
  value: { clientId: "id", editNumber: 1, outcome },
});

const cases: Readonly<Record<What, (court: Court) => void>> = {
  "stored twice": (now) => {
    now.asks(1, "nothing");
    now.asks(2, "create");
    now.stores(2, "create");
    now.asks(3, "move");
    now.stores(3, "move");
    now.stores(3, "move");
    now.judge.look();
  },
  "saved but not stored": ({ asks, says, judge }) => {
    asks(1, "create");
    says(1, saved(1));
    judge.look();
  },
  "left before it was stored": ({ hears }) => {
    hears(answer({ case: "saved", value: { position: 1 } }));
  },
  "stored something else": ({ asks, stores, judge }) => {
    asks(1, "create", 1);
    stores(1, "create", 2);
    judge.look();
  },
  "the log is damaged": (now) => {
    keepsOne(now);
    now.log.length = 0;
    now.judge.finish();
  },
  "refused but stored": ({ asks, stores, says, judge }) => {
    asks(1, "create");
    says(1, refused());
    judge.look();
    stores(1, "create");
    judge.look();
  },
  "wrong position": ({ asks, stores, says, judge }) => {
    asks(1, "create");
    stores(1, "create");
    says(1, saved(2));
    judge.look();
  },
  "the page forgot an edit": ({ asks, says, judge }) => {
    asks(1, "create");
    says(1, undefined);
    judge.look();
  },
  "gave up on an edit": ({ asks, says, judge }) => {
    asks(1, "create");
    says(1, { state: "unknown" });
    judge.look();
  },
  "the device lost an edit": ({ asks, judge }) => {
    asks(1, "create");
    judge.closes(1, undefined);
  },
  "an end was taken back": (now) => {
    keepsOne(now);
    now.says(1, { state: "open" });
    now.judge.look();
  },
  "a deleted id came back": (now) => {
    keepsOne(now);
    now.asks(2, "delete");
    now.stores(2, "delete");
    now.asks(3, "create");
    now.stores(3, "create");
    now.judge.look();
  },
  "stored a wrong edit": ({ asks, stores, judge }) => {
    asks(1, "set a field twice");
    stores(1, "set a field twice");
    judge.look();
  },
  "never ended": ({ asks, judge }) => {
    asks(1, "create");
    judge.finish();
  },
  "never live again": ({ goesOffline, judge }) => {
    goesOffline();
    judge.finish();
  },
  "canvases differ": (now) => {
    keepsOne(now);
    now.shows(card("card 1", "edit 1", { id: "Bo" }));
    now.judge.finish();
  },
  "went back": (now) => {
    keepsOne(now);
    now.shows();
    now.judge.look();
  },
  "shows what is not stored": ({ shows, judge }) => {
    shows(card("card 1", "edit 9"));
    judge.look();
  },
};

test.each(Object.entries(cases))("the judge finds: %s", (what, play) => {
  const now = court();

  play(now);

  expect(now.trouble()).toMatchObject({ tag: "broken", what });
});

test("the judge finds nothing when an edit ends well", () => {
  const now = court();

  keepsOne(now);
  now.hears(answer({ case: "saved", value: { position: 1 } }));
  now.asks(2, "delete");
  now.says(2, refused());
  now.judge.look();
  now.hears(
    answer({ case: "refused", value: { reason: RefusalReason.numberReused } }),
  );
  now.judge.finish();

  expect(now.trouble()).toBeUndefined();
});
