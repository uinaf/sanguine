import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";

import type { Change, OneOrMore } from "@sanguine.build/core/define";
import type { ClaimingJournal, Owner } from "@sanguine.build/journal";
import { requireName } from "@sanguine.build/journal/names";
import type { ObjectStorage } from "@sanguine.build/journal/object";
import type { Claims } from "@sanguine.build/room";
import type { AnyAgent, openInnerTab } from "@sanguine.build/server/agents";
import { instance, number, object, parse, string } from "valibot";

import { hasEnded } from "./ended.ts";

type Tab = ReturnType<typeof openInnerTab>;

type AgentCanvas = Parameters<AnyAgent["run"]>[0];

type Edit = Parameters<Tab["device"]["keep"]>[0]["edits"][number]["edit"];

type Answer = {
  readonly status: "saved" | "refused" | "undecided";
  readonly code?: string;
  readonly message?: string;
  readonly next?: string;
};

/**
 * What the object knows about one operation.
 *
 * - `not_saved` is final: that edit cannot land any more. To try again, name a new operation.
 * - `not_sent`: the edit was refused before the object kept anything of it. It cannot land, and the
 *   operation stays free: the same name may be used again, also for another payload. Only `editAs` can
 *   say so. The object does not remember it, so a later question hears `unknown`.
 * - `other_payload`: another payload has this name, so nothing was sent for this one.
 * - `unknown` promises nothing. It may be saved, or land later, or belong to somebody else.
 * - `full`: there is no place for another intent, so nothing was sent. Only `editAs` can say so, and the
 *   operation stays free.
 */
export type Outcome = "saved" | "not_saved" | "not_sent" | "other_payload" | "unknown" | "full";

/**
 * Who asked for an operation, and in which run of the agent. The caller has authenticated all of it.
 * Each part, and each operation, is a name as the journal takes it, and a payload is well-formed text.
 * Every call rejects anything else, because the disk and the digest would take it for another text.
 */
export type RunName = {
  readonly canvas: string;
  readonly agent: string;
  readonly person: string;
  readonly generation: string;
};

export type Operations = {
  /** Names this run of the agent, also after the object has started again. */
  readonly generation: string;
  /**
   * Sends one edit for this operation, and never a second one. `payload` is everything that the caller
   * chose. `answer` is there only when this call made the edit, and says why it was refused. When it
   * rejects, ask `wasSaved`. Two callers at once hear the same outcome. Only the first runs `issue`.
   *
   * `issue` writes to the SQLite of the same object, in the one transaction that keeps the intent, right
   * before the edit may leave. So what it writes is there exactly when the intent is. When it throws,
   * neither is kept and nothing is sent. It must return `undefined` synchronously. A later revocation
   * requires stopping the run: an edit that already has an intent can still be saved.
   */
  readonly editAs: (
    operation: string,
    payload: string,
    changes: OneOrMore<Change>,
    issue?: () => undefined,
  ) => Promise<{ readonly outcome: Outcome; readonly answer?: Answer }>;
};

export type Intents = {
  /** Asks what became of an operation, also of an earlier run. It sends nothing. */
  readonly wasSaved: (run: RunName, operation: string, payload: string) => Promise<Outcome>;
  /**
   * Makes room. Each operation of that run is `unknown` from then on. It answers `false` and keeps
   * everything while the run works, or while one of its edits is on its way or `unknown`, also after the
   * code of the agent has returned. So after the object has started again, it keeps a run until somebody
   * has opened the canvas. It always keeps an edit from before a restore whose answer nobody has here.
   */
  readonly forget: (run: RunName) => Promise<boolean>;
};

const Bytes = instance(ArrayBuffer);

const Row = object({
  ...{ payload: Bytes, history: string(), fence: number() },
  ...{ made_at: number(), random: Bytes, digest: Bytes },
});

const Asked = object({ operation: string(), payload: Bytes });

const Count = object({ count: number() });

const table = `
  CREATE TABLE IF NOT EXISTS agent_intent (
    canvas TEXT NOT NULL,
    agent TEXT NOT NULL,
    person TEXT NOT NULL,
    generation TEXT NOT NULL,
    operation TEXT NOT NULL,
    payload BLOB NOT NULL,
    history TEXT NOT NULL,
    fence INTEGER NOT NULL,
    made_at INTEGER NOT NULL,
    random BLOB NOT NULL,
    digest BLOB NOT NULL,
    PRIMARY KEY (canvas, agent, person, generation, operation)
  ) STRICT, WITHOUT ROWID
`;

const ofRun = "canvas = ? AND agent = ? AND person = ? AND generation = ?";

const partsOf = ({ canvas, agent, person, generation }: RunName) =>
  [canvas, agent, person, generation].map(requireName);

const keyOf = (run: RunName, operation: string) =>
  JSON.stringify([...partsOf(run), requireName(operation)]);

function digestOf(payload: string): Uint8Array {
  if (!payload.isWellFormed()) {
    throw new Error("a payload cannot have half of a surrogate pair");
  }

  return new Uint8Array(createHash("sha256").update(payload).digest());
}

const isSame = (one: Uint8Array, other: Uint8Array) =>
  one.length === other.length && one.every((byte, at) => byte === other[at]);

const given = new WeakMap<object, Operations>();

/**
 * What an agent got beside its canvas. Nothing when its object keeps no intents, and nothing for a copy
 * of that canvas, such as the one that an Effect agent gets.
 */
export const operationsOf = (canvas: object): Operations | undefined => given.get(canvas);

type Attempt = {
  readonly run: RunName;
  readonly operation: string;
  readonly payload: Uint8Array;
  readonly issue: Parameters<Operations["editAs"]>[3];
  result?: ReturnType<Operations["editAs"]> | undefined;
  random?: Uint8Array;
  sentIn?: Pick<Edit, "run" | "countsIn">;
  isKept: boolean;
  isRefused: boolean;
};

function issueNow(issue: Attempt["issue"]): void {
  const result: unknown = issue?.();

  if (result !== undefined) {
    void Promise.resolve(result).catch(() => undefined);
    throw new TypeError("issuing an operation must return undefined without waiting");
  }
}

type Parts = {
  readonly storage: Pick<ObjectStorage, "sql" | "sync" | "transactionSync">;
  readonly journal: ClaimingJournal;
  readonly most: number;
};

/**
 * Remembers which edit an agent sent for which operation, so that a lost answer can be looked up.
 *
 * The edit id stays random (E2). The row with it is on disk before the edit leaves the tab, so an
 * operation without a row was never sent. The journal alone says if the edit was saved (J12), and
 * no transaction here goes around a call of the journal. An edit that the log lacks is `not_saved` only
 * when it was refused, when its run has ended in the log (S8), or when a newer claim than the one it was
 * sent under fences it (J8).
 *
 * A newer claim proves nothing while a tab of this same object still has the edit, because the tab sends
 * it again (E6). A closed tab proves nothing either, because the room can still have it (H5). The attempt
 * in memory says so. It stays until the edit is saved or was never sent, or until its run is forgotten.
 */
export function openIntents({ storage, journal, most }: Parts) {
  const { sql } = storage;
  const context = new AsyncLocalStorage<Attempt>();
  const attempts = new Map<string, Attempt>();
  const naming = new Set<Attempt>();
  const working = new Map<string, RunName>();
  const owners = new Map<string, { readonly owner: Owner; confirmed: number }>();

  const rows = (query: string, ...values: Array<string | number | Uint8Array>) =>
    Array.from(sql.exec(query, ...values));

  rows(table);

  function find(run: RunName, operation: string) {
    const [row] = rows(
      `SELECT * FROM agent_intent WHERE ${ofRun} AND operation = ?`,
      ...[...partsOf(run), operation],
    );

    if (row === undefined) {
      return undefined;
    }

    const { payload, random, digest, made_at: madeAt, history, fence } = parse(Row, row);

    return {
      ...{ history, fence, madeAt, payload: new Uint8Array(payload) },
      ...{ random: new Uint8Array(random), digest: new Uint8Array(digest) },
    };
  }

  function isFull(): boolean {
    const [row] = rows("SELECT count(*) AS count FROM agent_intent");
    const reserved = [...attempts.values()].filter(({ isKept }) => !isKept);

    return parse(Count, row).count + reserved.length >= most;
  }

  async function keep(attempt: Attempt, edit: Edit): Promise<void> {
    const { run, operation, payload } = attempt;
    const owner = owners.get(run.canvas)?.owner;

    if (owner === undefined) {
      throw new Error("nobody has claimed the canvas of this edit");
    }

    storage.transactionSync(() => {
      issueNow(attempt.issue);
      rows(
        "INSERT INTO agent_intent VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        ...[...partsOf(run), operation, payload, edit.madeIn, owner.fence],
        ...[edit.madeAt, edit.random, edit.digest],
      );
    });
    attempt.isKept = true;
    attempt.sentIn = { run: edit.run, countsIn: edit.countsIn };
    await storage.sync();
  }

  async function lookUp(run: RunName, operation: string, asked: Uint8Array): Promise<Outcome> {
    const attempt = attempts.get(keyOf(run, operation));
    const intent = find(run, operation);
    const first = intent ?? attempt;

    if (first !== undefined && !isSame(first.payload, asked)) {
      return "other_payload";
    }

    const owned = owners.get(run.canvas);

    if (intent === undefined || owned === undefined || intent.history !== owned.owner.history) {
      return "unknown";
    }

    const { owner } = owned;
    const finding = await journal.find({ ...owner, log: "" }, [intent]);

    if (finding.tag !== "found") {
      return "unknown";
    }

    const [stored] = finding.edits;
    const { sentIn, isRefused = false } = attempt ?? {};

    const isOver =
      stored === undefined &&
      sentIn !== undefined &&
      !isRefused &&
      (await hasEnded(journal, {
        ...{ owner, ...sentIn, agent: run.agent, person: run.person },
        through: Math.min(finding.head, owned.confirmed),
      }));

    if ((await journal.renew(owner)) === "lost") {
      return "unknown";
    }

    if (stored !== undefined) {
      return isSame(stored.digest, intent.digest) && stored.position <= owned.confirmed
        ? "saved"
        : "unknown";
    }

    if (intent.madeAt < finding.start - 1) {
      return "unknown";
    }

    const isFinal = attempt === undefined ? owner.fence > intent.fence : isRefused || isOver;

    return isFinal ? "not_saved" : "unknown";
  }

  async function send(attempt: Attempt, edit: () => Promise<Answer>) {
    const key = keyOf(attempt.run, attempt.operation);

    try {
      const answer = await context.run(attempt, edit);

      if (answer.status === "saved" && !attempt.isKept) {
        throw new Error("an edit was sent without its intent");
      }

      attempt.isRefused = answer.status === "refused";

      if (attempt.isRefused && !attempt.isKept) {
        return { outcome: "not_sent", answer } as const;
      }

      if (answer.status === "saved") {
        attempts.delete(key);

        return { outcome: "saved", answer } as const;
      }

      return { outcome: attempt.isRefused ? "not_saved" : "unknown", answer } as const;
    } finally {
      attempt.result = undefined;
      naming.delete(attempt);

      if (!attempt.isKept) {
        attempts.delete(key);
      }
    }
  }

  const editIn =
    (run: RunName, canvas: AgentCanvas): Operations["editAs"] =>
    async (operation, payload, changes, issue) => {
      const key = keyOf(run, operation);
      const asked = digestOf(payload);
      const open = attempts.get(key);

      if (open?.result !== undefined && isSame(open.payload, asked)) {
        const { outcome } = await open.result;

        return { outcome };
      }

      if (open !== undefined || find(run, operation) !== undefined) {
        return { outcome: await lookUp(run, operation, asked) };
      }

      if (working.get(run.agent) !== run) {
        throw new Error("this run of the agent is over");
      }

      if (isFull()) {
        return { outcome: "full" };
      }

      const attempt: Attempt = {
        ...{ run, operation, payload: asked, issue },
        ...{ isKept: false, isRefused: false },
      };

      attempts.set(key, attempt);
      attempt.result = send(attempt, () => canvas.edit(changes));

      return attempt.result;
    };

  const intents: Intents = {
    wasSaved: async (run, operation, payload) => lookUp(run, operation, digestOf(payload)),
    forget: async (run) => {
      const parts = partsOf(run);
      const own = [...attempts].filter(([, each]) => keyOf(each.run, "") === keyOf(run, ""));

      if (
        [...working.values()].some(({ generation }) => generation === run.generation) ||
        own.some(([, { result }]) => result !== undefined)
      ) {
        return false;
      }

      const kept = rows(`SELECT operation, payload FROM agent_intent WHERE ${ofRun}`, ...parts);

      for (const row of kept) {
        const { operation, payload } = parse(Asked, row);
        const isRefused = attempts.get(keyOf(run, operation))?.isRefused ?? false;

        if (!isRefused && (await lookUp(run, operation, new Uint8Array(payload))) === "unknown") {
          return false;
        }
      }

      rows(`DELETE FROM agent_intent WHERE ${ofRun}`, ...parts);

      for (const [key] of own) {
        attempts.delete(key);
      }

      await storage.sync();

      return true;
    },
  };

  return {
    intents,
    watchClaims: (claims: Claims): Claims => ({
      ...claims,
      open: async (canvas, ...rest) => {
        const opened = await claims.open(canvas, ...rest);
        const { history, fence, head } = opened.claim;

        owners.set(canvas, { owner: { canvas, history, fence }, confirmed: head });

        return opened;
      },
    }),
    watchJournal: <J extends ClaimingJournal>(watched: J): J => ({
      ...watched,
      commit: async (batch) => {
        const answer = await watched.commit(batch);
        const owned = owners.get(batch.canvas);

        if (
          answer.tag === "stored" &&
          batch.log === "" &&
          owned?.owner.history === batch.history &&
          owned.owner.fence === batch.fence
        ) {
          owned.confirmed = Math.max(owned.confirmed, answer.head);
        }

        return answer;
      },
    }),
    watchTab: (run: Omit<RunName, "generation">, tab: Tab): Tab => {
      const current = { ...run, generation: crypto.randomUUID() };

      working.set(run.agent, current);

      return {
        ...tab,
        newName: () => {
          const name = tab.newName();
          const attempt = context.getStore();

          if (
            attempt?.run === current &&
            attempt.random === undefined &&
            attempts.get(keyOf(current, attempt.operation)) === attempt
          ) {
            attempt.random = name;
            naming.add(attempt);
          }

          return name;
        },
        device: {
          ...tab.device,
          keep: async (kept, closed) => {
            for (const attempt of naming) {
              if (attempt.run !== current) {
                continue;
              }

              const { random } = attempt;

              const own = [...kept.edits, ...kept.unseen].find(
                ({ edit }) => random !== undefined && isSame(edit.random, random),
              );

              if (own !== undefined && own.edit.request === undefined && own.edit.run !== 0) {
                naming.delete(attempt);
                await keep(attempt, own.edit);
              }
            }

            await tab.device.keep(kept, closed);
          },
        },
      };
    },
    watchAgent: (agent: AnyAgent): AnyAgent => ({
      ...agent,
      run: async (canvas, stopped) => {
        const run = working.get(agent.name);

        if (run === undefined) {
          throw new Error("this run of the agent has no tab");
        }

        given.set(canvas, { generation: run.generation, editAs: editIn(run, canvas) });

        try {
          return await agent.run(canvas, stopped);
        } finally {
          if (working.get(agent.name) === run) {
            working.delete(agent.name);
          }
        }
      },
    }),
  };
}
