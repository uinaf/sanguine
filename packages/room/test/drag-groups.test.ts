import { protocol } from "@sanguine.build/proto/protocol";
import {
  type ClientMessageKind,
  decodeServerMessage,
  encodeClientMessage,
} from "@sanguine.build/proto/v1";
import { expect, onTestFinished, test } from "vite-plus/test";

import { create, edit, nameOfSender, senderOf, set } from "../../core/test/words.ts";
import { dragBytes, dragRoomBytes, dragsMs, leastMessageBytes } from "../src/budget.ts";
import {
  becomes,
  eventually,
  hears,
  joined,
  openWorld,
  pageOf,
  settle,
  type Tab,
  wordsOf,
  type World,
} from "./harness.ts";

type Seen = {
  readonly ids: ReadonlyArray<string>;
  readonly isEnd: boolean;
  readonly bytes: number;
};

async function watches(here: World) {
  const { sender } = senderOf("bot");
  const heard: Array<string> = [];
  const drags: Array<Seen> = [];
  let isWelcome = false;
  let knowsGroups = false;

  const seat = here.rooms.join("canvas", {
    sender,
    send: (bytes) => {
      const message = decodeServerMessage(bytes);

      expect.assert(message.ok);

      const { kind } = message.value;

      if (kind.case === "welcome") {
        isWelcome = true;
        knowsGroups = kind.value.groupDrags !== undefined;
      } else if (kind.case === "mark") {
        queueMicrotask(() => {
          say(kind);
        });
      } else if (kind.case === "drag") {
        const { clientId, drag } = kind.value;
        const ids = [drag.objectId, ...(drag.more?.objectIds ?? [])];
        const [field] = drag.fields;
        const x = field?.value.kind.case === "whole" ? field.value.kind.value : "nowhere";
        const what = field === undefined ? "ends" : "drags";
        const to = field === undefined ? "" : ` to ${x}`;

        drags.push({ ids, isEnd: field === undefined, bytes: bytes.length });
        heard.push(`${clientId} ${what} ${ids.join(" ")}${to} before ${drag.nextEdit}`);
      } else {
        heard.push(...wordsOf(message.value));
      }
    },
    close: () => {
      heard.push("closed");
    },
  });

  const say = (kind: ClientMessageKind): void => {
    const message = encodeClientMessage({ oldestOpenEdit: 1, kind });

    expect.assert(message.ok);
    seat.receive(message.bytes);
  };

  here.clients.set("R", nameOfSender(sender));
  say({
    case: "hello",
    value: {
      ...{ protocol, clientId: "R", historyId: "", position: 0 },
      ...{ pass: "", page: pageOf("R"), groupDrags: {} },
    },
  });
  await becomes(() => isWelcome, true);

  return { heard, drags, knowsGroups: () => knowsGroups };
}

const hand = ([objectId = "", ...objectIds]: ReadonlyArray<string>) => ({
  objectId,
  more: objectIds.length === 0 ? undefined : { objectIds },
});

function drag(tab: Tab, ids: ReadonlyArray<string>, x: number, length = 0): void {
  const place = { name: "x", value: { kind: { case: "whole", value: x } } } as const;

  const filling = {
    ...{ name: "y", value: { kind: { case: "text", value: "y".repeat(length) } } as const },
  };

  tab.say({
    case: "drag",
    value: {
      ...hand(ids),
      fields: length === 0 ? [place] : [place, filling],
      nextEdit: tab.nextEdit(),
    },
  });
}

const ends = (tab: Tab, ids: ReadonlyArray<string>): void => {
  tab.say({ case: "drag", value: { ...hand(ids), fields: [], nextEdit: tab.nextEdit() } });
};

async function round({ clock }: World): Promise<void> {
  await eventually("the room waits for its next round", () => clock.sleeping().includes(dragsMs));
  clock.pass(dragsMs);
  await settle();
}

async function rounds({ clock }: World, count: number): Promise<void> {
  await settle();

  for (let done = 0; done < count; done += 1) {
    clock.pass(dragsMs);
    await settle();
  }
}

const rests = ({ clock }: World): void => {
  expect(clock.sleeping(), "no round is planned").not.toContain(dragsMs);
};

test("a group moves in one message, and also ends in one", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await watches(here)];

  expect(bot.knowsGroups(), "the welcome says that this room takes groups").toBe(true);
  [1, 2, 3].forEach((x) => drag(ann, ["a", "b", "c"], x));
  expect(bot.heard.splice(0)).toEqual(["A drags a b c to 1 before 1"]);
  await round(here);
  expect(bot.heard.splice(0)).toEqual(["A drags a b c to 3 before 1"]);
  ends(ann, ["a", "b", "c"]);
  await round(here);
  expect(bot.heard).toEqual(["A ends a b c before 1"]);
  await round(here);
  rests(here);
});

test("an older reader clears a single drag when the mark joins a group", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await watches(here)];
  const old = await joined(here, "B");

  old.heard.length = 0;
  drag(ann, ["b"], 1);
  await rounds(here, 2);
  expect(old.heard.splice(0)).toEqual(["A drags b to 1"]);
  drag(ann, ["a", "b"], 2);
  await rounds(here, 2);
  expect(old.heard.splice(0)).toEqual(["A ends its drag of b"]);
  ends(ann, ["a", "b"]);
  await rounds(here, 2);
  expect(old.heard.splice(0)).toEqual([]);
  expect(bot.heard).toEqual([
    "A drags b to 1 before 1",
    "A drags a b to 2 before 1",
    "A ends a b before 1",
  ]);
  drag(ann, ["c"], 3);
  await rounds(here, 2);
  expect(old.heard).toEqual(["A drags c to 3"]);
  rests(here);
});

test.each(["first", "last"])(
  "an older reader sees the single drag even when its turn comes %s",
  async (turn) => {
    const here = openWorld();

    const [ann, ben, old] = [
      await joined(here, "A"),
      await joined(here, "B"),
      await joined(here, "C"),
    ];

    const bot = await watches(here);

    const single = (x: number) => drag(ann, ["x"], x);

    const groups = (x: number) => {
      drag(ben, ["a", "b"], x);
      drag(ben, ["c", "d"], x);
    };

    const order = turn === "first" ? [single, groups] : [groups, single];

    order.forEach((move) => move(1));
    await round(here);

    for (const x of [2, 3]) {
      old.heard.length = 0;
      bot.heard.length = 0;
      order.forEach((move) => move(x));
      await round(here);
      expect(old.heard).toEqual([`A drags x to ${x}`]);
      expect(bot.heard.toSorted()).toEqual([
        `A drags x to ${x} before 1`,
        `B drags a b to ${x} before 1`,
        `B drags c d to ${x} before 1`,
      ]);
    }

    await rounds(here, 2);
    rests(here);
  },
);

test("an older reader keeps a still mark when another drag joins a group", async () => {
  const here = openWorld();

  const [ann, ben, old] = [
    await joined(here, "A"),
    await joined(here, "B"),
    await joined(here, "C"),
  ];

  const bot = await watches(here);

  old.heard.length = 0;
  drag(ann, ["x"], 1);
  drag(ben, ["x"], 2);
  drag(ben, ["y"], 3);
  await rounds(here, 3);
  expect(old.heard.splice(0)).toEqual(["A drags x to 1", "B drags x to 2", "B drags y to 3"]);
  bot.heard.length = 0;
  ben.heard.length = 0;

  drag(ben, ["x", "z"], 4);
  drag(ben, ["x", "z"], 5);
  await rounds(here, 3);
  ends(ben, ["x", "z"]);
  await rounds(here, 2);
  expect(old.heard.splice(0)).toEqual(["B ends its drag of x"]);
  expect(ben.heard, "no echo").toEqual([]);
  expect(bot.heard).toEqual([
    "B drags x z to 4 before 1",
    "B drags x z to 5 before 1",
    "B ends x z before 1",
  ]);
  ends(ann, ["x"]);
  ends(ben, ["y"]);
  await rounds(here, 3);
  expect(old.heard).toEqual(["A ends its drag of x", "B ends its drag of y"]);
  rests(here);
});

test("a group of singles ends only what an older reader saw, within each round", async () => {
  const here = openWorld();
  const [ann, old] = [await joined(here, "A"), await joined(here, "B")];
  const bot = await watches(here);
  const fits = Math.floor(dragBytes / leastMessageBytes);
  const ids = Array.from({ length: fits + 2 }, (_, index) => `s${index}`);

  old.heard.length = 0;

  for (const id of ids) {
    drag(ann, [id], 1);
  }

  await rounds(here, 4);
  expect(old.heard.splice(0)).toEqual(ids.map((id) => `A drags ${id} to 1`));
  bot.heard.length = 0;
  drag(ann, ids, 2);
  await settle();
  expect(old.heard.length, "the ends take space too").toBeLessThanOrEqual(fits);
  expect(old.heard.length).toBeGreaterThan(0);
  expect(bot.heard, "the group goes first").toEqual([`A drags ${ids.join(" ")} to 2 before 1`]);
  await rounds(here, 3);
  expect(old.heard).toEqual(ids.map((id) => `A ends its drag of ${id}`));
  expect(bot.heard).toEqual([`A drags ${ids.join(" ")} to 2 before 1`]);
  rests(here);
});

test.each([
  ["saved", "held"],
  ["saved", "cancelled"],
  ["saved", "gone"],
  ["refused", "held"],
  ["refused", "cancelled"],
  ["refused", "gone"],
] as const)(
  "an older reader waits for the first drop to be %s while the new group is %s",
  async (answer, next) => {
    const here = openWorld();
    const [ann, old] = [await joined(here, "A"), await joined(here, "B")];
    const bot = await watches(here);
    const release = Promise.withResolvers<undefined>();
    const saving = answer === "saved";

    onTestFinished(() => release.resolve(undefined));
    here.answer(async (batch, really) => {
      await release.promise;

      return really(batch);
    });
    here.confirm(async (really) => {
      await release.promise;

      return really();
    });
    old.heard.length = 0;
    drag(ann, ["a"], 7);
    ann.edit(edit("A1/x", "ann", [saving ? create("a", { x: 7 }) : set("a", "x", 7)]));
    ends(ann, ["a"]);
    await becomes(() => (saving ? here.batches.length : here.questions()), 1);
    drag(ann, ["a", "b"], 9);
    await rounds(here, 2);
    expect(bot.heard.splice(0)).toEqual(["A drags a to 7 before 1", "A drags a b to 9 before 2"]);

    if (next === "cancelled") {
      ends(ann, ["a", "b"]);
    } else if (next === "gone") {
      ann.leaves();
    }

    await rounds(here, 2);
    expect(old.heard.splice(0), "no jump before the answer").toEqual(["A drags a to 7"]);
    expect(bot.heard.splice(0), "no part of the group jumps back").toEqual([]);
    rests(here);
    release.resolve(undefined);
    await hears(old, saving ? "entry 1 is A1" : "A ends its drag of a");
    await rounds(here, 3);
    const entry = saving ? ["entry 1 is A1"] : [];
    const end = next === "held" ? [] : ["A ends a b before 2"];

    expect(bot.heard.splice(0)).toEqual([...entry, ...end]);

    if (next === "held") {
      ends(ann, ["a", "b"]);
      await rounds(here, 2);
      expect(bot.heard).toEqual(["A ends a b before 2"]);
    }

    expect(old.heard).toEqual([saving ? "entry 1 is A1" : "A ends its drag of a"]);
    rests(here);
  },
);

test.each(["on the page", "in the room"] as const)(
  "a page leaves with its second drop %s, and the whole group waits for the first drop",
  async (where) => {
    const here = openWorld();
    const [ann, old] = [await joined(here, "A"), await joined(here, "B")];
    const bot = await watches(here);
    const stored = Promise.withResolvers<undefined>();

    onTestFinished(() => stored.resolve(undefined));
    here.answer(async (batch, really) => {
      await stored.promise;

      return really(batch);
    });
    old.heard.length = 0;
    drag(ann, ["a"], 7);
    ann.edit(edit("A1/x", "ann", [create("a", { x: 7 }), create("b", { x: 0 })]));
    ends(ann, ["a"]);
    await becomes(() => here.batches.length, 1);
    drag(ann, ["a", "b"], 9);
    await rounds(here, 2);
    expect(bot.heard.splice(0)).toEqual(["A drags a to 7 before 1", "A drags a b to 9 before 2"]);

    if (where === "in the room") {
      ann.edit(edit("A2/x", "ann", [set("a", "x", 9), set("b", "x", 9)]));
    }

    ann.say({ case: "drag", value: { ...hand(["a", "b"]), fields: [], nextEdit: 3 } });
    await settle();
    ann.leaves();
    await rounds(here, 3);
    expect(old.heard.splice(0)).toEqual(["A drags a to 7"]);
    expect(bot.heard.splice(0), "the first drop has no answer").toEqual([]);
    rests(here);
    stored.resolve(undefined);
    await hears(old, where === "in the room" ? "entry 2 is A2" : "entry 1 is A1");
    await rounds(here, 3);
    expect(bot.heard).toEqual([
      "entry 1 is A1",
      where === "in the room" ? "entry 2 is A2" : "A ends a b before 2",
    ]);
    expect(old.heard).toEqual(
      where === "in the room" ? ["entry 1 is A1", "entry 2 is A2"] : ["entry 1 is A1"],
    );
    rests(here);
  },
);

test("a page leaves with a drop on the page, and an edit before the drag does not hold it", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await watches(here)];
  const stored = Promise.withResolvers<undefined>();

  onTestFinished(() => stored.resolve(undefined));
  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });
  ann.edit(edit("A1/x", "ann", [create("a", { x: 7 })]));
  await becomes(() => here.batches.length, 1);
  drag(ann, ["a"], 9);
  ann.say({ case: "drag", value: { ...hand(["a"]), fields: [], nextEdit: 3 } });
  await settle();
  ann.leaves();
  await rounds(here, 3);
  expect(bot.heard.splice(0)).toEqual(["A drags a to 9 before 2", "A ends a before 2"]);
  rests(here);
  stored.resolve(undefined);
  await becomes(() => bot.heard, ["entry 1 is A1"]);
});

test("an older reader sees a single return after it moved in a group", async () => {
  const here = openWorld();
  const [ann, old] = [await joined(here, "A"), await joined(here, "B")];
  const bot = await watches(here);

  old.heard.length = 0;
  drag(ann, ["a"], 1);
  drag(ann, ["a", "b"], 2);
  await round(here);
  drag(ann, ["b"], 3);
  await round(here);
  ends(ann, ["a", "b"]);
  await rounds(here, 2);
  expect(old.heard).toEqual([
    "A drags a to 1",
    "A ends its drag of a",
    "A drags b to 3",
    "A ends its drag of b",
  ]);
  expect(bot.heard).toEqual([
    "A drags a to 1 before 1",
    "A drags a b to 2 before 1",
    "A drags b to 3 before 1",
    "A ends a before 1",
    "A ends b before 1",
  ]);
  rests(here);
});

test("an edit takes its objects out of a group that waits, also the first one", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await watches(here)];

  ann.edit(
    edit(
      "A1/x",
      "ann",
      ["a", "b", "c", "d"].map((id) => create(id, { x: 0 })),
    ),
  );
  await hears(ann, "A1 saved");
  drag(ann, ["first"], 1);
  drag(ann, ["a", "b", "c", "d"], 5);
  ann.edit(edit("A2/x", "ann", [set("a", "x", 9), set("c", "x", 9)]));
  await hears(ann, "A2 saved");
  await round(here);
  expect(bot.heard.splice(0)).toEqual([
    "entry 1 is A1",
    "A drags first to 1 before 2",
    "entry 2 is A2",
    "A drags b d to 5 before 2",
  ]);
  ends(ann, ["a", "b", "c", "d"]);
  await round(here);
  expect(bot.heard, "nobody saw a or c move").toEqual(["A ends b d before 2"]);
  await rounds(here, 2);
  rests(here);
});

test("a newer place takes its objects out of a group that waits, and both parts stay whole", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await watches(here)];

  drag(ann, ["first"], 1);
  drag(ann, ["a", "b", "c", "d"], 5);
  drag(ann, ["c", "a"], 6);
  await round(here);
  expect(bot.heard.splice(0).toSorted()).toEqual([
    "A drags b d to 5 before 1",
    "A drags c a to 6 before 1",
    "A drags first to 1 before 1",
  ]);
  ends(ann, ["first", "a", "b", "c", "d"]);
  await rounds(here, 3);
  expect(
    bot.drags
      .filter(({ isEnd }) => isEnd)
      .flatMap(({ ids }) => ids)
      .toSorted(),
  ).toEqual([...["a", "b", "c", "d", "first"]]);
  rests(here);
});

test("an object that is named twice counts once, and ends once", async () => {
  const here = openWorld({ memory: { dragObjects: 2 } });
  const [ann, bot] = [await joined(here, "A"), await watches(here)];

  drag(ann, ["a", "b", "a", "b", "b"], 1);
  drag(ann, ["b", "a", "b"], 2);
  drag(ann, ["a", "a"], 3);
  await round(here);
  expect(bot.heard.splice(0).toSorted()).toEqual([
    "A drags a b to 1 before 1",
    "A drags a to 3 before 1",
    "A drags b to 2 before 1",
  ]);
  ends(ann, ["b", "a", "b", "a"]);
  await rounds(here, 3);
  expect(bot.heard.toSorted()).toEqual(["A ends a before 1", "A ends b before 1"]);
  rests(here);
});

test("a group that goes past the limit of objects changes nothing, and fits when others end", async () => {
  const here = openWorld({ memory: { dragObjects: 4 } });
  const [ann, bot] = [await joined(here, "A"), await watches(here)];

  drag(ann, ["a", "b", "c"], 1);
  drag(ann, ["c", "d", "e"], 2);
  await rounds(here, 2);
  expect(bot.heard.splice(0), "five are too many").toEqual(["A drags a b c to 1 before 1"]);
  rests(here);
  drag(ann, ["c", "d"], 3);
  await rounds(here, 2);
  expect(bot.heard.splice(0), "c counts already").toEqual(["A drags c d to 3 before 1"]);
  ends(ann, ["a", "b"]);
  await rounds(here, 2);
  drag(ann, ["e", "f"], 4);
  await rounds(here, 2);
  expect(bot.heard).toEqual(["A ends a b before 1", "A drags e f to 4 before 1"]);
  rests(here);
});

test("a group gives back its bytes once, also when it goes piece by piece", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await watches(here)];

  ann.edit(edit("A1/x", "ann", [create("b", { x: 0 })]));
  await hears(ann, "A1 saved");
  bot.heard.length = 0;

  for (let number = 2; number <= 25; number += 1) {
    drag(ann, ["first"], number);
    drag(ann, ["a", "b"], number, 2000);
    drag(ann, ["a"], number);
    ann.edit(edit(`A${number}/x`, "ann", [set("b", "x", number)]));
    await hears(ann, `A${number} saved`);
    await rounds(here, 3);
    expect(bot.heard.splice(0), `with edit ${number}`).toEqual([
      `A drags first to ${number} before ${number}`,
      `entry ${number} is A${number}`,
      `A drags a to ${number} before ${number}`,
    ]);
    rests(here);
  }

  drag(ann, ["first"], 0);

  for (let x = 1; x <= 8; x += 1) {
    drag(ann, [`one${x}`, `two${x}`], x, 7000);
  }

  await rounds(here, 10);
  expect(bot.heard, "4 of 7 KB fit into 32 KiB, and each of them is whole").toEqual([
    "A drags first to 0 before 26",
    ...[5, 6, 7, 8].map((x) => `A drags one${x} two${x} to ${x} before 26`),
  ]);
  rests(here);
});

test("when an edit leaves less space, the rest of the oldest group goes, and newer ones stay whole", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await watches(here)];

  here.answer(() => new Promise(() => {}));
  drag(ann, ["first"], 1);
  drag(ann, ["a", "b", "c", "d"], 1, 7000);
  drag(ann, ["b", "a"], 2, 7000);
  drag(ann, ["e", "f"], 3, 7000);
  ann.edit(edit("A1/x", "ann", [create("card", { x: "x".repeat(15_000) })]));
  await rounds(here, 5);
  expect(bot.heard.toSorted()).toEqual([
    "A drags b a to 2 before 1",
    "A drags e f to 3 before 1",
    "A drags first to 1 before 1",
  ]);
  rests(here);
});

test("an end names the edit after the newest place, so a group can end in two messages", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await watches(here)];

  drag(ann, ["a", "b", "c"], 1);
  ann.edit(edit("A1/x", "ann", [create("other", { x: 0 })]));
  await hears(ann, "A1 saved");
  drag(ann, ["b"], 2);
  ends(ann, ["a", "b", "c"]);
  await rounds(here, 3);
  expect(bot.heard.slice(0, 2)).toEqual(["A drags a b c to 1 before 1", "entry 1 is A1"]);
  expect(bot.heard.slice(2).toSorted()).toEqual(["A ends a c before 1", "A ends b before 2"]);
  rests(here);
});

test("a drop holds back only the marks that moved on with it, and not the rest of their group", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await watches(here)];
  const stored = Promise.withResolvers<undefined>();
  const ids = ["a", "b", "c", "d"];

  onTestFinished(() => stored.resolve(undefined));

  const endsBefore = (nextEdit: number, over: ReadonlyArray<string>): void => {
    ann.say({ case: "drag", value: { ...hand(over), fields: [], nextEdit } });
  };

  ann.edit(
    edit(
      "A1/x",
      "ann",
      ids.map((id) => create(id, { x: 0 })),
    ),
  );
  await hears(ann, "A1 saved");
  drag(ann, ids, 1);
  ann.edit(edit("A2/x", "ann", [create("other", { x: 0 })]));
  await hears(ann, "A2 saved");
  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });
  drag(ann, ["c", "d"], 2);
  ann.edit(edit("A3/x", "ann", [set("c", "x", 9)]));
  endsBefore(2, ["a", "b"]);
  endsBefore(4, ["c"]);
  endsBefore(3, ["d"]);
  await rounds(here, 3);
  expect(bot.heard.splice(0), "only d waits for the drop of c").toEqual([
    "entry 1 is A1",
    "A drags a b c d to 1 before 2",
    "entry 2 is A2",
    "A ends a b before 2",
  ]);
  rests(here);
  stored.resolve(undefined);
  await hears(ann, "A3 saved");
  await rounds(here, 3);
  expect(bot.heard.toSorted()).toEqual(["A ends d before 3", "entry 3 is A3"]);
  rests(here);
});

test("a cancelled group does not wait for a drop of another group with the same next edit", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await watches(here)];
  const confirmed = Promise.withResolvers<undefined>();

  onTestFinished(() => confirmed.resolve(undefined));
  here.confirm(async (really) => {
    await confirmed.promise;

    return really();
  });
  drag(ann, ["a", "b"], 1);
  drag(ann, ["c", "d"], 2);
  await round(here);
  ends(ann, ["c", "d"]);
  ann.edit(edit("A1/x", "ann", [set("a", "x", 9), set("b", "x", 9)]));
  ends(ann, ["a", "b"]);
  await becomes(here.questions, 1);
  await rounds(here, 3);
  expect(bot.heard.splice(0), "only the group with a drop waits").toEqual([
    "A drags a b to 1 before 1",
    "A drags c d to 2 before 1",
    "A ends c d before 1",
  ]);
  rests(here);
  confirmed.resolve(undefined);
  await becomes(() => bot.heard, ["A ends a b before 1"]);
  await rounds(here, 2);
  rests(here);
});

test("what a drop leaves out of the group ends after its answer, and does not stay in the hand", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await watches(here)];
  const stored = Promise.withResolvers<undefined>();

  ann.edit(edit("A1/x", "ann", [create("a", { x: 0 }), create("b", { x: 0 })]));
  await hears(ann, "A1 saved");
  here.answer(async (batch, really) => {
    await stored.promise;

    return really(batch);
  });
  drag(ann, ["a", "b", "c"], 1);
  ann.edit(edit("A2/x", "ann", [set("a", "x", 9), set("b", "x", 9)]));
  ends(ann, ["a", "b", "c"]);
  await rounds(here, 3);
  expect(bot.heard.splice(0), "the drop has no answer").toEqual([
    "entry 1 is A1",
    "A drags a b c to 1 before 2",
  ]);
  stored.resolve(undefined);
  await hears(ann, "A2 saved");
  await rounds(here, 3);
  expect(bot.heard.toSorted()).toEqual(["A ends c before 2", "entry 2 is A2"]);
  rests(here);
});

test("a refused drop ends the whole group in one message, and not before the answer", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await watches(here)];
  const confirmed = Promise.withResolvers<undefined>();

  here.confirm(async (really) => {
    await confirmed.promise;

    return really();
  });
  drag(ann, ["a", "b"], 1);
  ann.edit(edit("A1/x", "ann", [set("a", "x", 9), set("b", "x", 9)]));
  ends(ann, ["a", "b"]);
  await becomes(here.questions, 1);
  await rounds(here, 3);
  expect(bot.heard.splice(0)).toEqual(["A drags a b to 1 before 1"]);
  confirmed.resolve(undefined);
  await becomes(() => bot.heard, ["A ends a b before 1"]);
  await rounds(here, 2);
  rests(here);
});

test("when a page leaves, the group that others saw ends, and nobody hears of the rest", async () => {
  const here = openWorld();
  const [ann, bot] = [await joined(here, "A"), await watches(here)];

  drag(ann, ["a", "b"], 1);
  drag(ann, ["a", "b", "c"], 2);
  ann.leaves();
  await rounds(here, 3);
  expect(bot.heard).toEqual(["A drags a b to 1 before 1", "A ends a b before 1"]);
  rests(here);
});

const crowd = 160;
const share = dragRoomBytes / crowd;

const names = Array.from({ length: 100 }, (_, index) => `${index}`.padEnd(64, "x"));

async function shownBeforeTheCrowd(here: World) {
  const [ann, bot] = [await joined(here, "A"), await watches(here)];

  drag(ann, names, 1);
  expect(bot.drags.map(({ ids }) => ids)).toEqual([names]);

  const [{ bytes } = { bytes: 0 }] = bot.drags.splice(0);

  expect(bytes, "too large for the crowd").toBeGreaterThan(share);
  expect(bytes, "and not for two").toBeLessThanOrEqual(dragBytes);

  for (let index = 2; index < crowd; index += 1) {
    await joined(here, `B${index}`, { author: "cem" });
  }

  await rounds(here, 2);
  rests(here);

  return { ann, bot };
}

type Watcher = Awaited<ReturnType<typeof watches>>;

async function endsInTurns(here: World, ann: Tab, { drags }: Watcher): Promise<void> {
  const ended: Array<string> = [];

  drags.length = 0;
  ends(ann, names);
  await settle();

  for (let turn = 1; turn <= 5; turn += 1) {
    const seen = drags.splice(0);
    const bytes = seen.reduce((sum, each) => sum + each.bytes, 0);

    expect(bytes, `the bytes of round ${turn}`).toBeLessThanOrEqual(share);
    expect(seen.every(({ isEnd }) => isEnd)).toBe(true);
    ended.push(...seen.flatMap(({ ids }) => ids));
    await rounds(here, 1);
  }

  expect(ended.toSorted()).toEqual(names.toSorted());
  rests(here);
}

test("the end of a group is cut when more readers came and it fits into no round", async () => {
  const here = openWorld();
  const { ann, bot } = await shownBeforeTheCrowd(here);

  await endsInTurns(here, ann, bot);
});

test("a group that fits into no round any more is forgotten as a whole, and blocks nothing", async () => {
  const here = openWorld();
  const { ann, bot } = await shownBeforeTheCrowd(here);
  const fewer = names.slice(0, 60);

  drag(ann, names, 2);
  await rounds(here, 3);
  expect(bot.drags, "no part of it").toEqual([]);
  rests(here);
  drag(ann, fewer, 3);
  await rounds(here, 2);
  expect(bot.drags.map(({ ids }) => ids)).toEqual([fewer]);
  await endsInTurns(here, ann, bot);
});
