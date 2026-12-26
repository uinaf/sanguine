import { setTimeout as sleep } from "node:timers/promises";

import {
  type Change,
  type ClientMessageKind,
  decodeServerMessage,
  encodeClientMessage,
  encodeEditContent,
  RefusalReason,
  type ServerMessageKind,
} from "@sanguine.build/proto/v1";
import { quietQuestion } from "@sanguine.build/proto/quiet";
import { instance, parse } from "valibot";
import type { WebSocket } from "ws";

import { newApplied } from "./applied.ts";
import { type Door, knock } from "./door.ts";
import { afterMs } from "./work.ts";

type Answered = { readonly end: string; readonly position: number };

type Sent = Answered & { readonly sentMs: number | null };

export type Reader = {
  readonly position: () => number;
  /** Acts with the moment this connection first applied the entry. */
  readonly when: (position: number, act: (at: number) => void) => void;
  readonly closes: () => number;
  /** How often the server said that it saves an edit later. */
  readonly waits: () => number;
  readonly loaded: Promise<void>;
  /** How many edits went out more than once, because the connection was lost. */
  readonly again: () => number;
  /** The time until the room answers. It hears nobody while it does something else. */
  readonly ask: () => Promise<number>;
  readonly edit: (changes: ReadonlyArray<Change>) => Promise<Sent>;
  readonly close: () => void;
  /** Loses the connection, and comes back like after any loss. */
  readonly leave: () => void;
};

type Options = {
  readonly keep?: (entry: Uint8Array) => void;
  readonly lateMs?: () => number;
};

const reasons = new Map<number, string>(
  Object.entries(RefusalReason).map(([name, reason]) => [reason, name]),
);

const askMs = 15_000;

const deafMs = 30_000;
const againMs = 1000;

const digest = async (content: Uint8Array) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(content)));

/**
 * Speaks the messages of a page and has no core, so one computer can carry hundreds. It does what a page
 * owes the server: it comes back, sends open edits again and answers a mark.
 */
export function openReader(door: Door, { keep, lateMs = () => 0 }: Options = {}): Reader {
  const page = crypto.getRandomValues(new Uint8Array(16));
  const open = new Map<number, { readonly say: () => void; readonly end: (a: Answered) => void }>();
  const applied = newApplied();
  const loaded = Promise.withResolvers<void>();
  const me = { clientId: "", historyId: "", position: 0, goal: -1, isLive: false };
  const counts = { closes: 0, waits: 0, number: 0, again: 0 };
  const asked: Array<() => void> = [];
  let socket: WebSocket;
  let pieces = new Uint8Array();
  let isOver = false;

  const say = (kind: ClientMessageKind) => {
    const message = encodeClientMessage({
      oldestOpenEdit: open.keys().next().value ?? counts.number + 1,
      kind,
    });

    if (!message.ok) {
      throw new Error(`the message is not allowed: ${message.refusal.field}`);
    }

    if (socket.readyState === socket.OPEN) {
      socket.send(message.bytes);
    }
  };

  function take(after: number, entries: ReadonlyArray<Uint8Array>): void {
    if (after !== me.position) {
      throw new Error(`entries after ${after} came to a reader at ${me.position}`);
    }

    me.position += entries.length;
    applied.advance(me.position);

    if (keep !== undefined) {
      for (const entry of entries) {
        keep(entry);
      }
    }
  }

  function hear(kind: ServerMessageKind): void {
    switch (kind.case) {
      case "welcome":
        if (me.historyId !== "" && me.historyId !== kind.value.historyId) {
          throw new Error("the canvas has another history now");
        }

        me.clientId = kind.value.clientId;
        me.historyId = kind.value.historyId;
        me.goal = kind.value.position;
        me.isLive = true;

        for (const each of open.values()) {
          counts.again += 1;
          each.say();
        }

        break;
      case "entries":
        take(kind.value.after, kind.value.entries);
        break;
      case "part": {
        const { position, offset, size, bytes } = kind.value;

        if (offset === 0) {
          pieces = new Uint8Array(size);
        }

        pieces.set(bytes, offset);

        if (offset + bytes.length === size) {
          take(position - 1, [pieces]);
        }

        break;
      }

      case "answer": {
        const { editNumber, outcome } = kind.value;
        const mine = open.get(editNumber);

        open.delete(editNumber);
        mine?.end({
          end:
            outcome.case === "refused"
              ? (reasons.get(outcome.value.reason) ?? "refused")
              : outcome.case,
          position: outcome.case === "saved" ? outcome.value.position : 0,
        });
        break;
      }

      case "pong":
        asked.shift()?.();
        break;
      case "later":
        counts.waits += 1;
        break;
      case "mark":
        say(kind);
        break;
      default:
    }

    if (me.goal >= 0 && me.position >= me.goal) {
      loaded.resolve();
    }
  }

  function dial(): void {
    const mine = knock(door);
    let isClosed = false;

    const asking = setInterval(() => {
      if (mine.readyState === mine.OPEN) {
        mine.send(quietQuestion);
      }
    }, askMs);

    socket = mine;
    mine.on("open", () => {
      const { clientId, historyId, position } = me;

      say({ case: "hello", value: { protocol: 6, clientId, historyId, position, page, pass: "" } });
    });
    mine.on("message", (data, isBinary) => {
      if (!isBinary) {
        return;
      }

      const message = decodeServerMessage(new Uint8Array(parse(instance(ArrayBuffer), data)));

      if (!message.ok) {
        throw new Error("nobody can read this message");
      }

      const { kind } = message.value;

      afterMs(lateMs(), () => {
        if (!isClosed) {
          hear(kind);
        }
      });
    });
    mine.on("close", () => {
      isClosed = true;
      clearInterval(asking);
      me.isLive = false;

      for (const resolve of asked.splice(0)) {
        resolve();
      }

      if (!isOver) {
        counts.closes += 1;
        setTimeout(dial, againMs * (0.5 + Math.random()));
      }
    });
  }

  dial();

  return {
    ...{ position: applied.position, when: applied.when },
    closes: () => counts.closes,
    waits: () => counts.waits,
    again: () => counts.again,
    ask: async () => {
      const began = performance.now();
      const { promise, resolve } = Promise.withResolvers<void>();

      asked.push(resolve);
      say({ case: "ping", value: {} });
      await Promise.race([promise, sleep(deafMs, undefined, { ref: false })]);

      return performance.now() - began;
    },
    loaded: loaded.promise,
    edit: async (changes) => {
      const { clientId } = me;

      const asked = {
        ...{ changes, run: 0, countsIn: "", madeIn: me.historyId, madeAt: me.position },
        random: crypto.getRandomValues(new Uint8Array(16)),
      };

      const content = encodeEditContent(asked);

      if (!content.ok) {
        throw new Error(`the edit is not allowed: ${content.refusal.field}`);
      }

      const name = await digest(content.bytes);
      const { promise, resolve } = Promise.withResolvers<Answered>();
      const number = (counts.number += 1);
      const began = performance.now();
      let sentMs: number | null = null;

      const sayIt = () => {
        sentMs ??= performance.now() - began;

        say({ case: "edit", value: { clientId, number, digest: name, ...asked } });
      };

      open.set(number, { say: sayIt, end: resolve });

      if (me.isLive) {
        sayIt();
      }

      return { ...(await promise), sentMs };
    },
    leave: () => {
      socket.close();
    },
    close: () => {
      isOver = true;
      socket.close();
    },
  };
}
