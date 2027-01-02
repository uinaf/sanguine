import { randomBytes } from "node:crypto";

import {
  decodeServerMessage,
  encodeClientMessage,
  encodeServerMessage,
  ReconnectReason,
} from "@sanguine.build/proto/v1";
import { pageBytes, protocol } from "@sanguine.build/proto/protocol";
import { instance, is } from "valibot";
import { expect, onTestFinished, test, vi } from "vite-plus/test";

import { openDoor } from "../../apps/www/worker/door.ts";
import type { ServerSocket } from "../../apps/www/worker/platform.ts";
import { readPass, type Secrets, signPass } from "../../packages/access/src/access.ts";

const [most, eachProfile, heldMs, helloMs, answerMs] = [16, 8, 10_000, 5000, 10_000];
const secrets: Secrets = [randomBytes(32).toString("base64")];
const [canvas, history] = ["drawing", "history"];

class Socket extends EventTarget {
  readyState: number = WebSocket.OPEN;
  bufferedAmount = 0;
  readonly heard: Array<string> = [];
  onSend: ((data: ArrayBuffer) => void) | undefined;

  send(data: Uint8Array | ArrayBuffer): void {
    const bytes = new Uint8Array(data);
    const read = decodeServerMessage(bytes);

    if (this.onSend) {
      this.onSend(bytes.slice().buffer);
    } else if (read.ok) {
      const { kind } = read.value;

      this.heard.push(kind.case === "reconnect" ? `reconnect ${kind.value.reason}` : kind.case);
    }
  }

  close(): void {
    this.readyState = WebSocket.CLOSED;
  }

  ends(code: number): void {
    this.readyState = WebSocket.CLOSED;
    this.dispatchEvent(Object.assign(new Event("close"), { code }));
  }

  says(data: ArrayBuffer): void {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }

  get isOpen(): boolean {
    return this.readyState === WebSocket.OPEN;
  }
}

const isServer = (socket: Socket | ServerSocket): socket is ServerSocket =>
  is(instance(Socket), socket);

const asServer = (socket: Socket): ServerSocket =>
  isServer(socket) ? socket : expect.fail("not our socket");

function bytesOf(message: ReturnType<typeof encodeClientMessage>): ArrayBuffer {
  return message.ok ? new Uint8Array(message.bytes).buffer : expect.fail("cannot encode");
}

const helloOf = (page: Uint8Array, pass: string): ArrayBuffer =>
  bytesOf(
    encodeClientMessage({
      oldestOpenEdit: 1,
      kind: {
        case: "hello",
        value: { protocol, clientId: "", historyId: "", position: 0, pass, page },
      },
    }),
  );

const newPassOf = (pass: string): ArrayBuffer =>
  bytesOf(encodeClientMessage({ oldestOpenEdit: 1, kind: { case: "newPass", value: { pass } } }));

const welcomeOf = (writer: string): ArrayBuffer => {
  const message = encodeServerMessage({
    kind: {
      case: "welcome",
      value: {
        you: { id: writer },
        ...{ clientId: "client", historyId: history, position: 0, unreadUpTo: 0 },
      },
    },
  });

  return message.ok ? new Uint8Array(message.bytes).buffer : expect.fail("cannot encode a welcome");
};

async function settle(isDone: () => boolean, mostMs = 2000): Promise<void> {
  const began = performance.now();

  while (!isDone() && performance.now() - began < mostMs) {
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
  }
}

const passFor = (
  writer: string,
  lastsSeconds = 600,
  can: Parameters<typeof signPass>[0]["can"] = ["view", "edit"],
) =>
  signPass({
    ...{ secrets, canvas, history, position: 0, now: Date.now(), lastsSeconds },
    person: { id: writer, name: writer },
    can,
  });

type Page = { readonly writer: string; readonly id: Uint8Array; socket: Socket };

function start() {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: 1_800_000_000_000 });
  onTestFinished(() => {
    vi.useRealTimers();
  });

  const door = openDoor();
  const rooms = new Map<Socket, string>();
  const streams = new Map<object, { writer: string; leave: () => void }>();
  const reports: Array<string> = [];
  const host = { answers: true, opens: true };

  function knock(writer: string): Socket {
    const socket = new Socket();

    door.knock(writer, {
      page: asServer(socket),
      report: ({ message }) => reports.push(message),
      read: async (signed) => {
        const read = await readPass(signed, { secrets, canvas, history });

        return read.tag === "pass" && read.pass.person.id === writer ? read.pass : undefined;
      },
      openRoom: async () => {
        if (!host.opens) {
          throw new Error("no room");
        }

        const room = new Socket();

        room.onSend = () => {
          if (host.answers) {
            queueMicrotask(() => room.says(welcomeOf(writer)));
          }
        };

        rooms.set(room, writer);

        return asServer(room);
      },
    });

    return socket;
  }

  async function dial(page: Page, pass?: string): Promise<boolean> {
    page.socket = knock(page.writer);
    const { socket } = page;
    const before = rooms.size;

    socket.says(helloOf(page.id, pass ?? (await passFor(page.writer))));
    await settle(
      () => !socket.isOpen || socket.heard.length > 0 || (!host.answers && rooms.size > before),
    );

    return page.socket.heard.includes("welcome");
  }

  const newPage = (writer: string): Page => ({
    ...{ writer, id: new Uint8Array(randomBytes(pageBytes)) },
    socket: new Socket(),
  });

  async function enter(writer: string): Promise<Page> {
    const page = newPage(writer);

    expect(await dial(page), `${writer} gets in`).toBe(true);

    return page;
  }

  const fill = () =>
    Promise.all(Array.from({ length: most }, (_, index) => enter(`person${index % 8}`)));

  function show(writer: string, id?: string) {
    const stream: Parameters<typeof door.show>[1] = { id };
    const forget = door.show(writer, stream);

    if (forget === undefined) {
      return undefined;
    }

    const leave = () => {
      if (streams.delete(stream)) {
        forget();
      }
    };

    stream.close = leave;
    streams.set(stream, { writer, leave });

    return {
      leave,
      isOpen: () => streams.has(stream),
      says: () => {
        stream.isDoubted = false;
      },
    };
  }

  return {
    ...{ host, knock, dial, newPage, enter, fill, show, passFor, reports },
    inRoom: () => [...rooms].flatMap(([room, writer]) => (room.isOpen ? [writer] : [])),
    rooms: () => [...rooms.keys()].filter(({ isOpen }) => isOpen),
    shown: () => [...streams.values()].map(({ writer }) => writer),
  };
}

const full = [`reconnect ${ReconnectReason.full}`];
const passNeeded = [`reconnect ${ReconnectReason.passNeeded}`];
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

test("a place waits for a page that lost its network, and a visitor does not get it", async () => {
  const { fill, dial, newPage, inRoom } = start();
  const crowd = await fill();
  const visitor = newPage("visitor");

  crowd.forEach(({ socket }) => socket.ends(1006));
  expect(inRoom()).toHaveLength(0);
  await pass(heldMs - 1);
  expect(await dial(visitor)).toBe(false);
  expect(visitor.socket.heard).toEqual(passNeeded);

  for (const page of crowd) {
    expect(await dial(page), page.writer).toBe(true);
  }

  expect(await dial(visitor)).toBe(false);
  expect(inRoom()).toHaveLength(most);
});

test("a place waits 10 s for somebody who does not come back, and then a visitor gets it", async () => {
  const { fill, dial, newPage } = start();
  const [gone] = await fill();
  const visitor = newPage("visitor");

  gone?.socket.ends(1006);
  await pass(heldMs - 1);
  expect(await dial(visitor)).toBe(false);
  await pass(1);
  expect(await dial(visitor)).toBe(true);
  expect(await dial(gone ?? expect.fail())).toBe(false);
});

for (const code of [1000, 1001, 1005]) {
  test(`a goodbye with ${code} frees the place at once`, async () => {
    const { fill, dial, newPage } = start();
    const [leaver] = await fill();

    leaver?.socket.ends(code);
    expect(await dial(newPage("visitor"))).toBe(true);
  });
}

test("connections without a hello take no place and keep nobody out who had one", async () => {
  const { fill, dial, knock, newPage, inRoom } = start();
  const crowd = await fill();

  crowd.forEach(({ socket }) => socket.ends(1006));

  const silent = Array.from({ length: 40 }, (_, index) => knock(`silent${index}`));

  expect(silent.filter(({ isOpen }) => isOpen)).toHaveLength(most);
  expect(silent.slice(most).every(({ heard }) => heard[0] === full[0])).toBe(true);

  for (const page of crowd) {
    expect(await dial(page), page.writer).toBe(true);
  }

  await pass(helloMs);
  crowd.slice(0, 8).forEach(({ socket }) => socket.ends(1005));

  const waiting = Array.from({ length: 40 }, (_, index) => knock(`silent${index % 4}`));

  expect(waiting.filter(({ isOpen }) => isOpen)).toHaveLength(most);
  expect(inRoom()).toHaveLength(8);

  const [returning] = crowd.slice(8);

  returning?.socket.ends(1006);
  expect(await dial(returning ?? expect.fail())).toBe(true);
  await pass(helloMs);
  expect(waiting.every(({ isOpen }) => !isOpen)).toBe(true);
  expect(await dial(newPage("visitor"))).toBe(true);
});

test("a free place goes to the next who watches when the first does not come for it", async () => {
  const { fill, dial, newPage, passFor } = start();
  const [leaver] = await fill();
  const [first, second] = [newPage("first"), newPage("second")];

  for (const page of [first, second]) {
    expect(await dial(page, await passFor(page.writer, 600, ["view"]))).toBe(true);
    await pass(1);
  }

  leaver?.socket.ends(1005);
  await pass(1);
  expect(first.socket.heard).toEqual(["welcome", ...passNeeded]);
  expect(second.socket.heard).toEqual(["welcome"]);
  await pass(heldMs);
  expect(second.socket.heard).toEqual(["welcome", ...passNeeded]);
  expect(await dial(second)).toBe(true);
});

test("one free place calls in one who watches, also after two became free", async () => {
  const { fill, dial, newPage, passFor } = start();
  const [one, other] = await fill();
  const watching = ["first", "second", "third", "fourth"].map(newPage);

  for (const page of watching) {
    expect(await dial(page, await passFor(page.writer, 600, ["view"]))).toBe(true);
  }

  one?.socket.ends(1005);
  other?.socket.ends(1005);
  await pass(1);
  expect(watching.map(({ socket }) => socket.isOpen)).toEqual([false, false, true, true]);
  expect(await dial(watching[0] ?? expect.fail())).toBe(true);
  await pass(heldMs);
  expect(watching.map(({ socket }) => socket.isOpen)).toEqual([true, false, false, true]);
});

test("two free places that nobody came for go to the next two", async () => {
  const { fill, dial, newPage, passFor } = start();
  const [one, other] = await fill();
  const watching = ["first", "second", "third", "fourth", "fifth"].map(newPage);

  for (const page of watching) {
    expect(await dial(page, await passFor(page.writer, 600, ["view"]))).toBe(true);
  }

  one?.socket.ends(1005);
  other?.socket.ends(1005);
  await pass(heldMs + 1);
  expect(watching.map(({ socket }) => socket.isOpen)).toEqual([false, false, false, false, true]);
});

test("a page that watches and dials again keeps its cursors", async () => {
  const { fill, dial, newPage, passFor, show } = start();

  await fill();

  const page = newPage("late");
  const signed = await passFor("late", 600, ["view"]);

  expect(await dial(page, signed)).toBe(true);

  const { socket } = page;
  const cursors = show("late") ?? expect.fail();

  expect(await dial(page, signed)).toBe(true);
  expect(socket.isOpen).toBe(false);
  expect(cursors.isOpen()).toBe(true);
  page.socket.ends(1005);
  expect(cursors.isOpen()).toBe(false);
});

test("without a good pass, nobody takes a place or ends the page of somebody", async () => {
  const { enter, dial, newPage, passFor, inRoom } = start();
  const page = await enter("ann");
  const [old, foreign] = [await passFor("ann", 5), await passFor("ben")];

  await pass(6000);

  for (const wrong of ["", "a.b.c", foreign, old]) {
    const copy = { ...page };

    expect(await dial(copy, wrong)).toBe(false);
    expect(copy.socket.heard).toEqual(passNeeded);
  }

  expect(page.socket.isOpen).toBe(true);

  const stranger = { ...newPage("ben"), id: page.id };

  expect(await dial(stranger)).toBe(true);
  expect(page.socket.isOpen).toBe(true);
  expect(inRoom()).toEqual(["ann", "ben"]);
});

test("a failed return keeps the old end of the hold", async () => {
  const { fill, dial, host, newPage } = start();
  const [page] = await fill();
  const own = page ?? expect.fail();

  own.socket.ends(1006);

  for (let each = 0; each < 3; each += 1) {
    await pass(3000);
    host.opens = false;
    expect(await dial(own)).toBe(false);
    host.opens = true;
    expect(await dial(own, "a.b.c")).toBe(false);
  }

  expect(await dial(newPage("visitor"))).toBe(false);
  await pass(1000);
  expect(await dial(newPage("visitor"))).toBe(true);
});

test("a page behind a connection that nobody ended takes its own place again", async () => {
  const { fill, dial, inRoom, show, shown } = start();
  const crowd = await fill();

  crowd.forEach(({ writer }) => show(writer));
  expect(shown()).toHaveLength(most);

  const [page] = crowd;
  const own = page ?? expect.fail();
  const old = own.socket;

  expect(await dial(own)).toBe(true);
  expect(old.isOpen).toBe(false);
  expect(inRoom()).toHaveLength(most);
  expect(shown().filter((writer) => writer === own.writer)).toHaveLength(2);
  expect(show(own.writer)).toBeDefined();
  expect(show(own.writer)).toBeDefined();
  expect(show(own.writer)).toBeUndefined();

  old.ends(1006);
  expect(inRoom()).toHaveLength(most);
  expect(own.socket.isOpen).toBe(true);
});

test("a tab opened again gets the place that waits for its profile, and nobody else's", async () => {
  const { fill, dial, newPage } = start();
  const crowd = await fill();

  crowd[0]?.socket.ends(1006);
  await pass(1000);
  crowd[8]?.socket.ends(1006);

  const [again, third] = [newPage("person0"), newPage("person0")];

  expect(await dial(newPage("person1"))).toBe(false);
  expect(await dial(again)).toBe(true);
  expect(await dial(third)).toBe(true);
  expect(await dial(newPage("person0"))).toBe(false);

  again.socket.ends(1005);
  expect(await dial(newPage("visitor"))).toBe(false);
  expect(await dial(crowd[0] ?? expect.fail())).toBe(true);
});

async function lastPlace() {
  const world = start();

  const crowd = await Promise.all(
    Array.from({ length: most - 1 }, (_, at) => world.enter(`p${at}`)),
  );

  const [a, b, c, visitor] = [
    ...["ann", "ann", "ann"].map(world.newPage),
    world.newPage("visitor"),
  ];

  if (a === undefined || b === undefined || c === undefined || visitor === undefined) {
    return expect.fail("no pages");
  }

  expect(await world.dial(a)).toBe(true);

  return { ...world, crowd, a, b, c, visitor };
}

for (const how of ["dials again", "is lost and comes back", "is lost, fails and comes back"]) {
  test(`a used place still waits for its page after the other tab ${how}`, async () => {
    const { dial, host, a, b, visitor, inRoom } = await lastPlace();

    a.socket.ends(1006);
    await pass(1000);
    expect(await dial(b)).toBe(true);

    if (how !== "dials again") {
      b.socket.ends(1006);
    }

    if (how.includes("fails")) {
      host.opens = false;
      expect(await dial(b)).toBe(false);
      host.opens = true;
    }

    await pass(1000);
    expect(await dial(b)).toBe(true);
    b.socket.ends(1005);
    expect(await dial(visitor)).toBe(false);
    await pass(heldMs - 2001);
    expect(await dial(visitor), "1 ms before its end").toBe(false);
    expect(await dial(a)).toBe(true);
    expect(inRoom()).toHaveLength(most);
  });
}

test("a used place that is free again waits no longer than the first end", async () => {
  const { dial, a, b, visitor } = await lastPlace();

  a.socket.ends(1006);
  await pass(4000);
  await dial(b);
  await pass(1000);
  await dial(b);
  b.socket.ends(1005);
  await pass(heldMs - 5001);
  expect(await dial(visitor)).toBe(false);
  await pass(1);
  expect(await dial(visitor)).toBe(true);
});

test("a place that went from tab to tab waits for each of them", async () => {
  const { dial, a, b, c, visitor } = await lastPlace();

  a.socket.ends(1006);
  await pass(1000);
  await dial(b);
  b.socket.ends(1006);
  await pass(1000);
  await dial(c);
  c.socket.ends(1005);
  expect(await dial(visitor)).toBe(false);
  expect(await dial(b)).toBe(true);
  b.socket.ends(1005);
  expect(await dial(visitor)).toBe(false);
  expect(await dial(a)).toBe(true);
  a.socket.ends(1005);
  expect(await dial(visitor), "nobody is left").toBe(true);
});

test("a page that found another place and said goodbye keeps none", async () => {
  const { dial, crowd, a, b, newPage } = await lastPlace();

  a.socket.ends(1006);
  await dial(b);
  crowd[0]?.socket.ends(1005);
  expect(await dial(a)).toBe(true);
  a.socket.ends(1005);
  b.socket.ends(1005);
  expect([await dial(newPage("one")), await dial(newPage("two"))]).toEqual([true, true]);
});

test("a page whose old place went away while it tried another one keeps its end", async () => {
  const { dial, host, crowd, a, b, visitor, newPage } = await lastPlace();

  a.socket.ends(1006);
  await dial(b);
  crowd[0]?.socket.ends(1005);
  host.answers = false;
  await dial(a);
  b.socket.ends(1005);
  a.socket.ends(1006);
  host.answers = true;
  expect(await dial(visitor), "the place of the crowd").toBe(true);
  expect(await dial(newPage("other")), "the place of the page").toBe(false);
  await pass(heldMs);
  expect(await dial(newPage("other"))).toBe(true);
});

test("a page that dials again before its welcome gets no more time", async () => {
  const { dial, host, a, visitor } = await lastPlace();

  a.socket.ends(1006);
  await pass(6000);
  host.answers = false;
  await dial(a);
  await pass(3000);

  const { socket } = a;

  await dial(a);
  expect(socket.isOpen).toBe(false);
  a.socket.ends(1006);
  host.answers = true;
  expect(await dial(visitor)).toBe(false);
  await pass(1000);
  expect(await dial(visitor)).toBe(true);
});

test("a page that replaced its living connection and then failed waits for 10 s", async () => {
  const { dial, host, a, visitor } = await lastPlace();

  host.opens = false;
  expect(await dial(a)).toBe(false);
  host.opens = true;
  await pass(heldMs - 1);
  expect(await dial(visitor)).toBe(false);
  await pass(1);
  expect(await dial(visitor)).toBe(true);
});

test("a place remembers the last 8 pages that it owes", async () => {
  const { dial, newPage, a, visitor } = await lastPlace();
  const tabs = [a, ...Array.from({ length: 9 }, () => newPage("ann"))];

  for (const tab of tabs) {
    expect(await dial(tab)).toBe(true);
    tab.socket.ends(1006);
    await pass(10);
  }

  for (const tab of tabs.toReversed().slice(0, eachProfile)) {
    expect(await dial(visitor)).toBe(false);
    expect(await dial(tab)).toBe(true);
    tab.socket.ends(1005);
  }

  expect(await dial(visitor)).toBe(true);
});

test("a late end of a replaced connection changes nothing", async () => {
  for (const code of [1005, 1006]) {
    const { dial, a, b, visitor, inRoom } = await lastPlace();

    a.socket.ends(1006);
    await dial(b);

    const { socket } = b;

    await dial(b);
    socket.ends(code);
    expect(b.socket.isOpen).toBe(true);
    expect(inRoom()).toHaveLength(most);
    expect(await dial(visitor)).toBe(false);
    b.socket.ends(1005);
    expect(await dial(a)).toBe(true);
    vi.useRealTimers();
  }
});

test("a late goodbye of a replaced connection does not free the place", async () => {
  const { dial, a, visitor, inRoom } = await lastPlace();
  const { socket } = a;

  await dial(a);
  socket.ends(1005);
  expect(await dial(visitor)).toBe(false);
  expect(inRoom()).toHaveLength(most);
});

test("a profile with 8 places keeps them while its tabs take each other's", async () => {
  const { enter, dial, newPage, inRoom } = start();
  const tabs = await Promise.all(Array.from({ length: eachProfile }, () => enter("ann")));
  const [lost] = tabs;
  const [other, ben] = [newPage("ann"), await enter("ben")];

  lost?.socket.ends(1006);
  await dial(other);
  await dial(other);
  expect(await dial(newPage("ann"))).toBe(false);
  other.socket.ends(1005);
  ben.socket.ends(1006);
  expect(await dial(lost ?? expect.fail())).toBe(true);
  expect(await dial(newPage("ann")), "the place of another profile").toBe(false);
  expect(await dial(ben)).toBe(true);
  expect(inRoom()).toHaveLength(eachProfile + 1);
});

test("in random stories, a place waits exactly for the tabs that it owes one", async () => {
  let [kept, freed] = [0, 0];

  for (let seed = 1; seed <= 60; seed += 1) {
    const { dial, host, newPage, a, b, c, visitor } = await lastPlace();
    const random = randomFrom(seed * 7919);
    const pages = [a, b, c, newPage("ann")];
    const owed = new Map<Page, number>();
    let live: Page | undefined = a;

    for (let step = 0; step < 40; step += 1) {
      const action = random();
      const page = pages[Math.floor(random() * pages.length)] ?? a;

      if (action < 0.25 && live) {
        live.socket.ends(1006);
        owed.set(live, Date.now() + heldMs);
        live = undefined;
      } else if (action < 0.4 && live) {
        live.socket.ends(1005);
        live = undefined;
      } else if (action < 0.5 && live !== page) {
        host.opens = false;
        await dial(page);
        host.opens = true;
      } else if (action < 0.8) {
        const isFree = live === undefined || live === page;
        const { socket } = page;

        expect(await dial(page), `seed ${seed}, step ${step}: a tab`).toBe(isFree);

        if (isFree) {
          expect(live !== page || !socket.isOpen).toBe(true);
          live = page;
          owed.delete(page);
        }
      } else {
        await pass(Math.floor(random() * 5000));
      }

      const isKept = live !== undefined || [...owed.values()].some((until) => until > Date.now());

      expect(await dial(visitor), `seed ${seed}, step ${step}: a visitor`).toBe(!isKept);
      visitor.socket.ends(1005);
      kept += Number(isKept && live === undefined);
      freed += Number(!isKept);
    }

    vi.useRealTimers();
  }

  expect(kept).toBeGreaterThan(200);
  expect(freed).toBeGreaterThan(200);
});

test("a profile has at most 8 places, and places that wait count", async () => {
  const { enter, dial, newPage, inRoom, show } = start();
  const tabs = await Promise.all(Array.from({ length: eachProfile }, () => enter("ann")));

  expect(tabs.every(() => show("ann") !== undefined)).toBe(true);
  expect(show("ann")).toBeUndefined();
  expect(await dial(newPage("ann"))).toBe(false);
  tabs[0]?.socket.ends(1006);
  expect(await dial(newPage("ann"))).toBe(true);
  expect(await dial(tabs[0] ?? expect.fail())).toBe(false);
  expect(inRoom()).toHaveLength(eachProfile);
  expect(await dial(newPage("ben"))).toBe(true);
});

test("many profiles that come and go cannot take the place of one that lost its network", async () => {
  const { fill, dial, newPage, inRoom } = start();
  const crowd = await fill();
  const lost = crowd.slice(0, 4);

  lost.forEach(({ socket }) => socket.ends(1006));
  crowd.slice(4, 8).forEach(({ socket }) => socket.ends(1005));

  let entered = 0;

  for (let each = 0; each < 48; each += 1) {
    const page = newPage(`profile${each}`);

    entered += Number(await dial(page));
    page.socket.ends(each % 2 === 0 ? 1005 : 1006);
    await pass(100);
  }

  expect(entered).toBeGreaterThan(4);

  for (const page of lost) {
    expect(await dial(page), page.writer).toBe(true);
  }

  expect(inRoom()).toHaveLength(12);
});

test("when the room itself breaks, everybody keeps a place", async () => {
  const { fill, dial, newPage, rooms } = start();
  const crowd = await fill();

  rooms().forEach((room) => room.ends(1006));
  expect(crowd.every(({ socket }) => !socket.isOpen)).toBe(true);
  expect(await dial(newPage("visitor"))).toBe(false);

  for (const page of crowd) {
    expect(await dial(page)).toBe(true);
  }
});

test("a page that never got in, or whose pass has ended, keeps no place", async () => {
  const { host, dial, newPage, passFor, inRoom } = start();

  host.answers = false;

  const early = Array.from({ length: most }, (_, index) => newPage(`early${index % 8}`));

  for (const page of early) {
    await dial(page);
    page.socket.ends(1006);
  }

  host.answers = true;

  const short = await Promise.all(
    early.map(async (_, index) => {
      const writer = `short${index % 8}`;
      const page = newPage(writer);

      expect(await dial(page, await passFor(writer, 20))).toBe(true);

      return page;
    }),
  );

  await pass(19_000);
  expect(inRoom()).toHaveLength(most);
  await pass(1000);
  expect(inRoom()).toHaveLength(0);
  expect(short[0]?.socket.heard).toEqual(["welcome", ...passNeeded]);
  expect(await dial(newPage("visitor"))).toBe(true);
});

test("a new pass that comes in time keeps the place, and a late one does not", async () => {
  const { dial, newPage, passFor } = start();
  const [prompt, late] = [newPage("ann"), newPage("ben")];

  await dial(prompt, await passFor("ann", 20));
  await dial(late, await passFor("ben", 20));
  await pass(15_000);
  prompt.socket.says(newPassOf(await passFor("ann", 600)));
  await settle(() => false, 30);
  await pass(5000);
  late.socket.says(newPassOf(await passFor("ben", 600)));
  await settle(() => false, 30);
  expect(prompt.socket.isOpen).toBe(true);
  expect(late.socket.isOpen).toBe(false);
});

test("cursors: who has a place always gets a stream, also when others came first", async () => {
  const { enter, show, shown } = start();
  const watchers = Array.from({ length: most }, (_, index) => show(`watcher${index % 4}`));

  expect(watchers.every((each) => each !== undefined)).toBe(true);
  expect(show("another")).toBeUndefined();

  const page = await enter("ann");

  expect(show("ann")).toBeDefined();
  expect(shown()).toHaveLength(most);
  expect(show("ann")).toBeUndefined();

  page.socket.ends(1006);
  expect(show("another")).toBeUndefined();
});

test("cursors: a page that dials again closes no stream, and a full room still has one for it", async () => {
  const { fill, dial, show, shown } = start();
  const crowd = await fill();
  const streams = crowd.map(({ writer }) => show(writer) ?? expect.fail(writer));
  const [dead, healthy] = [streams[0], streams[8]];
  const own = crowd[0] ?? expect.fail();

  expect(await dial(own)).toBe(true);
  expect(streams.every((each) => each.isOpen())).toBe(true);
  healthy?.says();

  const again = show(own.writer);

  expect(again?.isOpen()).toBe(true);
  expect(dead?.isOpen()).toBe(false);
  expect(streams.filter((each) => each.isOpen())).toHaveLength(most - 1);
  expect(show(own.writer), "no stream too many").toBeUndefined();
  expect(shown()).toHaveLength(most);
});

test("a cursor can replace only its own stream when every other tab is quiet", async () => {
  const { enter, dial, show, shown } = start();
  const pages = await Promise.all(Array.from({ length: eachProfile }, () => enter("ann")));
  const all = pages.map(() => crypto.randomUUID());
  const streams = all.map((id) => show("ann", id) ?? expect.fail());
  const other = show("ben", all[5]) ?? expect.fail();

  expect(await dial(pages[5] ?? expect.fail())).toBe(true);
  expect(show("ann", crypto.randomUUID())).toBeUndefined();
  expect(show("ann")).toBeUndefined();
  const returned = show("ann", all[5]) ?? expect.fail();

  expect(streams.map((stream) => stream.isOpen())).toEqual([
    true,
    true,
    true,
    true,
    true,
    false,
    true,
    true,
  ]);
  expect(other.isOpen()).toBe(true);
  streams[5]?.leave();
  expect(returned.isOpen()).toBe(true);
  expect(shown()).toHaveLength(eachProfile + 1);
});

test("a cursor that reconnects on its own leaves no other copy in a quiet room", () => {
  const { show, shown } = start();
  const id = crypto.randomUUID();
  const older = show("ann", id) ?? expect.fail();
  const newer = show("ann", id) ?? expect.fail();

  expect(older.isOpen()).toBe(false);
  expect(newer.isOpen()).toBe(true);
  expect(shown()).toEqual(["ann"]);
});

test("a new named cursor cannot evict a quiet older page through its fallback", async () => {
  const { enter, show, dial } = start();
  const page = await enter("ann");
  const older = show("ann") ?? expect.fail();
  const ids = Array.from({ length: eachProfile - 1 }, () => crypto.randomUUID());
  const other = ids.map((id) => show("ann", id) ?? expect.fail());

  expect(await dial(page)).toBe(true);
  expect(show("ann", crypto.randomUUID())).toBeUndefined();
  expect(older.isOpen()).toBe(true);
  expect(show("ann")?.isOpen()).toBe(true);
  expect(older.isOpen()).toBe(false);
  expect(other.every((cursor) => cursor.isOpen())).toBe(true);
});

test("cursors: with 8 streams, a silent tab can lose its stream once and gets it back", async () => {
  const { enter, dial, show, shown } = start();
  const tabs = await Promise.all(Array.from({ length: eachProfile }, () => enter("ann")));
  const [idle, dead, ...busy] = tabs.map(() => show("ann") ?? expect.fail());

  await dial(tabs[1] ?? expect.fail());
  busy.forEach((each) => each.says());

  const again = show("ann");

  expect([idle?.isOpen(), dead?.isOpen()]).toEqual([false, true]);

  const idleAgain = show("ann");

  expect([again, idleAgain, ...busy].every((each) => each?.isOpen())).toBe(true);
  expect(dead?.isOpen()).toBe(false);
  expect(show("ann")).toBeUndefined();
  expect(shown()).toHaveLength(eachProfile);
});

test("cursors: a page whose connection was only replaced in the lobby puts no stream in doubt", async () => {
  const { fill, dial, show, shown, passFor } = start();
  const crowd = await fill();

  crowd.forEach(({ writer }) => show(writer));

  const [own, other] = crowd;

  expect(await dial({ ...(own ?? expect.fail()) }, await passFor("somebody"))).toBe(false);
  expect(show("person0")).toBeUndefined();
  expect(await dial(other ?? expect.fail())).toBe(true);
  expect(show("person0"), "another profile dialled").toBeUndefined();
  expect(shown()).toHaveLength(most);
});

test("cursors: a stream that somebody with a place has not opened yet is not for others", async () => {
  const { fill, show } = start();
  const crowd = await fill();

  crowd[0]?.socket.ends(1006);
  expect(show("visitor")).toBeUndefined();
  expect(crowd.every(({ writer }) => show(writer) !== undefined)).toBe(true);
});

function randomFrom(seed: number): () => number {
  let state = seed;

  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;

    return state / 2_147_483_648;
  };
}

test("in random stories, nobody is too many and nobody who comes back in time is refused", async () => {
  const world = start();
  const { dial, knock, newPage, inRoom, show, shown } = world;
  let [returned, refused] = [0, 0];

  for (let seed = 1; seed <= 40; seed += 1) {
    const random = randomFrom(seed * 7919);

    const pick = <T>(all: ReadonlyArray<T>): T | undefined =>
      all[Math.floor(random() * all.length)];

    const live = new Set<Page>();
    const lost = new Map<Page, { until: number; rivals: number }>();

    const lose = (page: Page) => {
      live.delete(page);
      lost.set(page, { until: Date.now() + heldMs, rivals: 0 });
    };

    for (let step = 0; step < 120; step += 1) {
      const action = random();
      const page = pick([...live]);

      if (action < 0.35) {
        const next = newPage(`${seed}-${Math.floor(random() * 5)}`);

        if (await dial(next)) {
          live.add(next);

          for (const [other, waits] of lost) {
            waits.rivals += Number(other.writer === next.writer);
          }
        } else {
          refused += 1;
        }
      } else if (action < 0.5 && page) {
        page.socket.ends(1006);
        lose(page);
      } else if (action < 0.55 && page) {
        page.socket.ends(1005);
        live.delete(page);
      } else if (action < 0.6 && page) {
        expect(await dial(page), `seed ${seed}, step ${step}: takes its own place`).toBe(true);
      } else if (action < 0.8) {
        const back = pick([...lost.keys()]);
        const waits = back && lost.get(back);

        if (back && waits) {
          const isIn = await dial(back);

          if (Date.now() < waits.until && waits.rivals === 0) {
            expect(isIn, `seed ${seed}, step ${step}: comes back in time`).toBe(true);
            returned += 1;
          }

          lost.delete(back);

          if (isIn) {
            live.add(back);

            for (const [other, others] of lost) {
              others.rivals += Number(other.writer === back.writer);
            }
          }
        }
      } else if (action < 0.85) {
        knock(`${seed}-silent${Math.floor(random() * 3)}`);
      } else if (action < 0.92) {
        show(`${seed}-${Math.floor(random() * 5)}`);
      } else {
        await pass(Math.floor(random() * 4000));
      }

      for (const all of [inRoom(), shown()]) {
        expect(all.length, `seed ${seed}, step ${step}`).toBeLessThanOrEqual(most);

        for (const writer of new Set(all)) {
          expect(all.filter((each) => each === writer).length).toBeLessThanOrEqual(eachProfile);
        }
      }

      expect(inRoom()).toHaveLength(live.size);
    }

    live.forEach(({ socket }) => socket.ends(random() < 0.5 ? 1005 : 1006));
    await pass(heldMs + answerMs);

    const next = await world.fill();

    expect(inRoom()).toHaveLength(most);
    next.forEach(({ socket }) => socket.ends(1005));
  }

  expect(returned).toBeGreaterThan(200);
  expect(refused).toBeGreaterThan(200);
});
