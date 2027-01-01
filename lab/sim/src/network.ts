import type { Sender } from "@sanguine.build/proto/v1";
import type { Listener, Socket } from "@sanguine.build/client";
import type { Peer, Seat } from "@sanguine.build/room";

import { type Process, type Stage, whenAwake } from "./stage.ts";
import type { Step } from "./story.ts";
import type { End, Wire, Wires } from "./wire.ts";

type Way = "up" | "down";

type How = Extract<Step, { do: "message" }>["how"];

type Cut = Extract<Step, { do: "cut" }>["how"];

/** A server as the network sees it. */
export type Address = {
  readonly process: Process;
  readonly join: (peer: Peer) => Seat;
};

export type Caller = {
  readonly tab: number;
  /** 1 is the client of the page itself. The others go on with the work of closed tabs. */
  readonly client: number;
  readonly sender: Sender;
  readonly process: Process;
};

type Stall = Extract<Step, { do: "stall" }>["way"];

type Item = {
  bytes: Uint8Array | "close";
  at: number;
  hasArrived: boolean;
  isStalled: boolean;
  forget: () => void;
};

type Pipe = {
  last: number;
  items: Set<Item>;
  held: Uint8Array | undefined;
  isCut: boolean;
  isGreeted: boolean;
};

type Line = {
  readonly name: string;
  readonly tab: number;
  readonly client: number;
  readonly server: Process;
  readonly pipes: Record<Way, Pipe>;
  readonly cut: (how: Cut) => void;
  readonly lose: (end: End, quietly: boolean) => void;
  readonly notice: () => void;
  readonly sever: () => void;
  readonly stall: (way: Way, until: number) => void;
  readonly isDead: () => boolean;
  readonly isLeft: () => boolean;
  isSilent: boolean;
};

export type Network = {
  readonly dial: (caller: Caller, address: Address | undefined, listener: Listener) => Socket;
  readonly cut: (tab: number, how: Cut) => void;
  /** The connection is gone, and the tab knows it in this moment. */
  readonly sever: (tab: number) => void;
  readonly tamper: (tab: number, way: Way, how: How) => void;
  readonly slow: (tab: number, ms: number, until: number) => void;
  /** Nothing goes through this way for a while, and then everything in its order. */
  readonly stall: (tab: number, way: Stall, lasts: number) => void;
  readonly loseServer: (process: Process, quietly: boolean) => void;
  readonly loseTab: (tab: number, quietly: boolean) => void;
  /** Cuts the connection. On the next one, the tab hears one message and then nothing. */
  readonly silence: (tab: number) => void;
  /** No more faults. */
  readonly heal: () => void;
  /** A server hears of the dead connections that their pages have left. A page finds out itself. */
  readonly notice: () => void;
};

/** Something that left a server on its way to a tab. */
export type Mail = {
  readonly tab: number;
  readonly client: number;
  readonly line: string;
  readonly server: string;
  readonly bytes: Uint8Array;
};

export type Watch = {
  readonly leavesPage: (mail: Omit<Mail, "server">) => void;
  readonly arrives: (mail: Mail) => void;
  /** Only while the tab has not closed the connection, since it hears nothing after that. */
  readonly isTold: (mail: Mail) => void;
  readonly left: (mail: Mail) => void;
  /** Once for each connection of a page, when the first of its two sides knows that it is over. */
  readonly ends: (tab: number, who: End) => void;
};

export function openNetwork(stage: Stage, wires: Wires, watch: Watch): Network {
  const lines = new Set<Line>();
  const tampering = new Map<string, How>();
  const slowed = new Map<number, { ms: number; until: number }>();
  const stalled = new Map<string, number>();
  const silenced = new Set<number>();
  const left = new Set<Line>();
  let calls = 0;
  let isHealed = false;

  function delayOf(tab: number, way: Way): number {
    const slow = slowed.get(tab);

    if (way === "down" && slow !== undefined && slow.until > stage.now()) {
      stage.saw("slow reader");

      return slow.ms;
    }

    return stage.delay(`${way} ${tab}`);
  }

  function dial(caller: Caller, address: Address | undefined, listener: Listener): Socket {
    const { tab, client, sender, process } = caller;
    const name = `line ${(calls += 1)} of ${process.name}`;

    const states: Record<End, "opening" | "open" | "closed"> = {
      tab: "opening",
      server: "opening",
    };

    let isDead = false;
    let isClosing = false;
    let isKnownToEnd = false;
    let seat: Seat | undefined;
    let wire: Wire | undefined;

    const isOver = () => states.tab === "closed" && states.server === "closed";

    const end = (who: End) => {
      if (!isKnownToEnd && client === 1) {
        watch.ends(tab, who);
      }

      isKnownToEnd = true;
    };

    const finish = () => {
      if (isOver()) {
        lines.delete(line);
      }
    };

    const tabHears = () => {
      if (states.tab !== "closed") {
        states.tab = "closed";
        end("tab");
        finish();

        if (process.isAlive) {
          listener.closed();
        }
      }
    };

    const serverHears = () => {
      whenAwake(stage, line.server, "news", () => {
        if (states.server !== "closed") {
          states.server = "closed";
          end("server");
          finish();

          if (line.server.isAlive) {
            seat?.leave();
          }
        }
      });
    };

    const closeWire = (by: End) => {
      const open = wire;

      wire = undefined;

      if (open !== undefined) {
        stage.wait(open.close(by));
      }
    };

    const deliver = (way: Way, item: Item) => {
      if (item.bytes === "close") {
        closeWire(way === "up" ? "tab" : "server");

        if (way === "up") {
          serverHears();
          stage.after(stage.delay("close"), `${name}: the tab hears that it is closed`, tabHears);
        } else {
          tabHears();
          stage.after(
            stage.delay("close"),
            `${name}: the server hears that it is closed`,
            serverHears,
          );
        }
      } else if (way === "up") {
        if (line.server.isAlive && states.server === "open") {
          stage.note(`${name}: up`, item.bytes);
          watch.arrives({
            ...{ tab, client, bytes: item.bytes },
            line: name,
            server: line.server.name,
          });
          seat?.receive(item.bytes);
        }
      } else if (process.isAlive && states.tab === "open") {
        stage.note(`${name}: down`, item.bytes);

        if (!isClosing) {
          watch.isTold({
            ...{ tab, client, bytes: item.bytes },
            line: name,
            server: line.server.name,
          });
        }

        listener.received(item.bytes);
      }
    };

    const send = (way: Way, item: Item, until = 0) => {
      if (until > item.at) {
        stage.saw(`message stalled ${way}`);
        item.isStalled = true;
      }

      item.at = Math.max(item.at, until);
      item.forget = stage.after(item.at - stage.now(), `${name}: ${way} arrives`, () => {
        item.hasArrived = true;
        whenAwake(stage, way === "up" ? line.server : process, "news", () => {
          line.pipes[way].items.delete(item);

          if (!isDead) {
            deliver(way, item);
          }
        });
      });
    };

    const put = (way: Way, bytes: Uint8Array | "close", extra = 0) => {
      const pipe = line.pipes[way];
      const at = Math.max(pipe.last, stage.now() + delayOf(tab, way) + extra);
      const item: Item = { bytes, at, hasArrived: false, isStalled: false, forget: () => {} };

      send(way, item, stalled.get(`${way} ${tab}`));

      pipe.last = item.at;
      pipe.items.add(item);

      if (bytes !== "close" && wire !== undefined) {
        stage.wait(
          wire.carry(way === "up" ? "tab" : "server", bytes).then((carried) => {
            item.bytes = carried;
          }),
        );
      }
    };

    const release = (way: Way, isOvertaken = false) => {
      const pipe = line.pipes[way];
      const { held } = pipe;

      pipe.held = undefined;

      if (held !== undefined) {
        stage.saw(`message ${isOvertaken ? "swap" : "late"} ${way}`);
        put(way, held);
      }
    };

    const push = (way: Way, bytes: Uint8Array) => {
      if (isDead || line.pipes[way].isCut) {
        return;
      }

      const pipe = line.pipes[way];
      const wanted = tampering.get(`${way} ${tab}`);
      const how = pipe.isGreeted || wanted === "double" ? wanted : undefined;

      if (how !== undefined && !pipe.isGreeted) {
        stage.saw(`first message ${how} ${way}`);
      }

      pipe.isGreeted = true;

      if (way === "down" && line.isSilent) {
        stage.saw("message of a silent server");

        return;
      }

      line.isSilent = way === "down" ? silenced.delete(tab) : line.isSilent;

      if (how !== undefined) {
        tampering.delete(`${way} ${tab}`);
      }

      if (how === "drop" || how === "double") {
        stage.saw(`message ${how} ${way}`);
      }

      switch (how) {
        case "drop": {
          const pipe = line.pipes[way];

          pipe.held = undefined;
          pipe.isCut = true;
          stage.after(2000 * stage.luck("late cut"), `${name}: breaks after a lost message`, () => {
            line.cut("clean");
          });
          break;
        }

        case "double":
          put(way, bytes);
          put(way, bytes);
          break;
        case "swap":
          pipe.held = bytes;
          stage.after(500, `${name}: the held message goes on`, () => {
            release(way);
          });
          break;
        case undefined:
          put(way, bytes);
          release(way, true);
          break;
      }
    };

    const afterAll = (way: Way, ms: number, what: string, act: () => void) => {
      stage.after(ms, what, () => {
        const { items, last } = line.pipes[way];

        if ([...items].some(({ hasArrived, isStalled }) => isStalled && !hasArrived)) {
          afterAll(way, last - stage.now(), what, act);
        } else {
          act();
        }
      });
    };

    const stop = (way: Way) => {
      const pipe = line.pipes[way];

      for (const item of pipe.items) {
        item.forget();
      }

      pipe.items.clear();
      pipe.held = undefined;
      pipe.isCut = true;
    };

    const line: Line = {
      ...{ name, tab, client, server: address?.process ?? { name: "nobody", isAlive: false } },
      pipes: {
        up: { last: 0, items: new Set(), held: undefined, isCut: false, isGreeted: false },
        down: { last: 0, items: new Set(), held: undefined, isCut: false, isGreeted: false },
      },
      ...{ isSilent: false, isDead: () => isDead && !isOver() },
      isLeft: () => states.tab === "closed",
      cut: (how) => {
        if (isDead || isOver()) {
          return;
        }

        stage.saw(`cut ${how}`);

        if (how === "half-open") {
          isDead = true;
          stop("up");
          stop("down");

          return;
        }

        stop("down");

        if (how === "clean") {
          stop("up");
        }

        const lateMs = how === "late" ? 1000 + 5000 * stage.luck("late") : stage.delay("cut");

        const upLast = line.pipes.up.items.size > 0 ? line.pipes.up.last - stage.now() : 0;

        stage.after(stage.delay("cut"), `${name}: the tab notices the cut`, tabHears);
        afterAll("up", Math.max(lateMs, upLast), `${name}: the server notices the cut`, () => {
          closeWire("server");
          serverHears();
        });
      },
      lose: (gone, quietly) => {
        const other = gone === "server" ? "tab" : "server";

        states[gone] = "closed";

        if (gone === "tab") {
          end("tab");
        }

        if (stage.luck("last words") < 0.5) {
          stop(gone === "server" ? "down" : "up");
        }

        if (quietly) {
          isDead = true;
        } else {
          const way = gone === "server" ? "down" : "up";
          const { last, items } = line.pipes[way];
          const ms = Math.max(stage.delay("cut"), items.size > 0 ? last - stage.now() : 0);

          afterAll(way, ms, `${name}: the ${other} notices that the ${gone} is gone`, () => {
            closeWire(other);
            (other === "tab" ? tabHears : serverHears)();
          });
        }

        finish();
      },
      stall: (way, until) => {
        const pipe = line.pipes[way];

        for (const item of pipe.items) {
          if (!item.hasArrived) {
            item.forget();
            send(way, item, until);
            pipe.last = Math.max(pipe.last, item.at);
          }
        }
      },
      sever: () => {
        stop("up");
        stop("down");
        closeWire("server");
        tabHears();
        stage.after(stage.delay("cut"), `${name}: the server notices the cut`, serverHears);
      },
      notice: () => {
        if (isDead) {
          closeWire("server");
          tabHears();
          serverHears();
        }
      },
    };

    const peer: Peer = {
      sender,
      send: (bytes) => {
        if (states.server === "open" && line.server.isAlive) {
          watch.left({ ...{ tab, client, bytes }, line: name, server: line.server.name });
          stage.note(`${name}: ${line.server.name} says`, bytes);
          push("down", bytes);
        }
      },
      close: () => {
        if (states.server === "open" && line.server.isAlive) {
          states.server = "closed";
          end("server");
          put("down", "close");
          stage.after(stage.delay("close"), `${name}: the server is told of its close`, () => {
            whenAwake(stage, line.server, "news", () => {
              if (line.server.isAlive) {
                seat?.leave();
              }
            });
          });
        }
      },
    };

    lines.add(line);

    if (address === undefined) {
      stage.saw("connection refused");
      stage.wait(wires.knock());
      stage.after(stage.delay("refuse"), `${name}: nobody answers`, () => {
        states.server = "closed";
        tabHears();
      });
    } else {
      wire = wires.connect();
      stage.wait(wire.opened);

      const reach = () => {
        if (isDead || states.tab === "closed" || states.server === "closed") {
          return;
        }

        if (!address.process.isAlive) {
          states.server = "closed";
          closeWire("server");
          tabHears();

          return;
        }

        states.server = "open";
        seat = address.join(peer);
        stage.after(stage.delay("dial"), `${name}: open`, () => {
          if (!isDead && states.tab === "opening" && process.isAlive) {
            states.tab = "open";
            listener.opened();
          }
        });
      };

      stage.after(stage.delay("dial"), `${name}: reaches ${address.process.name}`, () => {
        whenAwake(stage, address.process, "news", reach);
      });
    }

    return {
      send: (bytes) => {
        if (!process.isAlive) {
          return;
        }

        if (states.tab === "opening") {
          stage.stop("misused", `${name}: the tab sends before its socket is open`);

          throw new Error("InvalidStateError: the socket is still connecting");
        }

        if (states.tab === "open" && !isClosing) {
          stage.note(`${name}: ${process.name} says`, bytes);
          watch.leavesPage({ tab, client, line: name, bytes });
          push("up", bytes);
        }
      },
      close: () => {
        if (process.isAlive && !isClosing && states.tab !== "closed") {
          isClosing = true;
          end("tab");

          if (isDead) {
            stage.after(3000, `${name}: gives up closing`, tabHears);
          } else if (states.tab === "opening") {
            stage.after(stage.delay("close"), `${name}: closed before it was open`, () => {
              closeWire("tab");
              tabHears();
              serverHears();
            });
          } else {
            release("up");
            put("up", "close");
          }
        }
      },
    };
  }

  const linesOf = (tab: number): ReadonlyArray<Line> =>
    [...lines].filter((line) => line.tab === tab);

  return {
    dial,
    cut: (tab, how) => {
      for (const line of linesOf(tab)) {
        line.cut(how);
      }
    },
    sever: (tab) => {
      for (const line of linesOf(tab)) {
        line.sever();
      }
    },
    tamper: (tab, way, how) => {
      if (!isHealed) {
        tampering.set(`${way} ${tab}`, how);
      }
    },
    slow: (tab, ms, until) => {
      slowed.set(tab, { ms, until });
    },
    stall: (tab, way, lasts) => {
      if (isHealed) {
        return;
      }

      for (const each of way === "both" ? (["up", "down"] as const) : [way]) {
        const name = `${each} ${tab}`;
        const until = Math.max(stalled.get(name) ?? 0, stage.now() + lasts);

        stalled.set(name, until);

        for (const line of linesOf(tab)) {
          line.stall(each, until);
        }
      }
    },
    loseServer: (process, quietly) => {
      for (const line of [...lines].filter(({ server }) => server === process)) {
        line.lose("server", quietly);
      }
    },
    loseTab: (tab, quietly) => {
      for (const line of linesOf(tab)) {
        line.lose("tab", quietly);
      }
    },
    silence: (tab) => {
      if (!isHealed) {
        silenced.add(tab);

        for (const line of linesOf(tab)) {
          line.cut("clean");
        }
      }
    },
    heal: () => {
      isHealed = true;
      tampering.clear();
      silenced.clear();
      slowed.clear();
      stalled.clear();
    },
    notice: () => {
      for (const line of [...lines].filter((each) => each.isDead() || each.isSilent)) {
        if (!line.isLeft()) {
          if (!left.has(line)) {
            left.add(line);
            stage.saw(`page left with a ${line.isDead() ? "dead connection" : "silent server"}`);
          }
        } else if (line.isDead()) {
          line.notice();
        }
      }
    },
  };
}
