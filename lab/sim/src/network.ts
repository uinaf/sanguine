import type { Listener, Socket } from "@sanguine.build/client";
import type { Peer, Seat } from "@sanguine.build/room";

import type { Process, Stage } from "./stage.ts";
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
  readonly author: string;
  readonly process: Process;
};

type Item = { bytes: Uint8Array | "close"; forget: () => void };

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
  readonly isDead: () => boolean;
  isSilent: boolean;
  excuses: number;
};

export type Network = {
  readonly dial: (caller: Caller, address: Address | undefined, listener: Listener) => Socket;
  readonly cut: (tab: number, how: Cut) => void;
  /** The connection is gone, and the tab knows it in this moment. */
  readonly sever: (tab: number) => void;
  readonly tamper: (tab: number, way: Way, how: How) => void;
  readonly slow: (tab: number, ms: number, until: number) => void;
  readonly loseServer: (process: Process, quietly: boolean) => void;
  readonly loseTab: (tab: number, quietly: boolean) => void;
  /** Cuts the connection. On the next one, the tab hears one message and then nothing. */
  readonly silence: (tab: number) => void;
  /** No more faults. */
  readonly heal: () => void;
  /** Ends the connections that are of no use, except where a page must find that out itself. */
  readonly notice: (stateOf: (tab: number) => PageState) => void;
  /** Uses up one excuse of the newest connection of a client. */
  readonly excuses: (from: Pick<Caller, "tab" | "client">) => boolean;
};

export type PageState = { readonly isLive: boolean; readonly waitsForAnswer: boolean };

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
  readonly isTold: (mail: Mail) => void;
  readonly left: (mail: Mail) => void;
};

export function openNetwork(stage: Stage, wires: Wires, watch: Watch): Network {
  const lines = new Set<Line>();
  const tampering = new Map<string, How>();
  const slowed = new Map<number, { ms: number; until: number }>();
  const silenced = new Set<number>();
  const left = new Set<Line>();
  const newest = new Map<string, Line>();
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
    const { tab, client, author, process } = caller;
    const name = `line ${(calls += 1)} of ${process.name}`;

    const states: Record<End, "opening" | "open" | "closed"> = {
      tab: "opening",
      server: "opening",
    };

    let isDead = false;
    let seat: Seat | undefined;
    let wire: Wire | undefined;

    const isOver = () => states.tab === "closed" && states.server === "closed";

    const finish = () => {
      if (isOver()) {
        lines.delete(line);
      }
    };

    const tabHears = () => {
      if (states.tab !== "closed") {
        states.tab = "closed";
        finish();

        if (process.isAlive) {
          listener.closed();
        }
      }
    };

    const serverHears = () => {
      if (states.server !== "closed") {
        states.server = "closed";
        finish();

        if (line.server.isAlive) {
          seat?.leave();
        }
      }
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
        watch.isTold({
          ...{ tab, client, bytes: item.bytes },
          line: name,
          server: line.server.name,
        });
        listener.received(item.bytes);
      }
    };

    const put = (way: Way, bytes: Uint8Array | "close", extra = 0) => {
      const pipe = line.pipes[way];
      const at = Math.max(pipe.last, stage.now() + delayOf(tab, way) + extra);

      const forget = stage.after(at - stage.now(), `${name}: ${way} arrives`, () => {
        pipe.items.delete(item);

        if (!isDead) {
          deliver(way, item);
        }
      });

      const item: Item = { bytes, forget };

      pipe.last = at;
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
        line.excuses += way === "down" ? 1 : 0;
      }

      if (how === "drop" || how === "double") {
        stage.saw(`message ${how} ${way}`);
      }

      switch (how) {
        case "drop":
          stage.after(2000 * stage.luck("late cut"), `${name}: breaks after a lost message`, () => {
            line.cut("clean");
          });
          break;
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
      ...{ isSilent: false, excuses: 0, isDead: () => isDead && !isOver() },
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
        stage.after(Math.max(lateMs, upLast), `${name}: the server notices the cut`, () => {
          closeWire("server");
          serverHears();
        });
      },
      lose: (end, quietly) => {
        const other = end === "server" ? "tab" : "server";

        states[end] = "closed";

        if (stage.luck("last words") < 0.5) {
          stop(end === "server" ? "down" : "up");
        }

        if (quietly) {
          isDead = true;
        } else {
          const { last, items } = line.pipes[end === "server" ? "down" : "up"];
          const ms = Math.max(stage.delay("cut"), items.size > 0 ? last - stage.now() : 0);

          stage.after(ms, `${name}: the ${other} notices that the ${end} is gone`, () => {
            closeWire(other);
            (other === "tab" ? tabHears : serverHears)();
          });
        }

        finish();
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
      author,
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
          put("down", "close");
          stage.after(stage.delay("close"), `${name}: the server is told of its close`, () => {
            if (line.server.isAlive) {
              seat?.leave();
            }
          });
        }
      },
    };

    lines.add(line);
    newest.set(`${tab} ${client}`, line);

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
      stage.after(stage.delay("dial"), `${name}: reaches ${address.process.name}`, () => {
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
      });
    }

    let isClosing = false;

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
    },
    notice: (stateOf) => {
      for (const line of [...lines].filter((each) => each.isDead() || each.isSilent)) {
        const { isLive, waitsForAnswer } = stateOf(line.tab);

        if (waitsForAnswer || (line.isSilent && !isLive)) {
          if (!left.has(line)) {
            left.add(line);
            stage.saw(`page left with a ${line.isDead() ? "dead connection" : "silent server"}`);
          }
        } else if (line.isDead()) {
          line.notice();
        } else {
          line.isSilent = false;
          line.cut("clean");
        }
      }
    },
    excuses: ({ tab, client }) => {
      const line = newest.get(`${tab} ${client}`);

      if (line === undefined || line.excuses === 0) {
        return false;
      }

      line.excuses -= 1;

      return true;
    },
  };
}
