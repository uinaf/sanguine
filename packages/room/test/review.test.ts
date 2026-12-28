import type { Pass, Permission } from "@sanguine.build/access";
import { defineCanvas, defineNode, field } from "@sanguine.build/core/define";
import { expect, test } from "vite-plus/test";

import { openReview } from "../src/rooms.ts";

const Card = defineNode("card", {
  fields: { title: field.string() },
  size: { width: 100, height: 50 },
});

const canvas = defineCanvas("incident", { nodes: [Card] });

function pass(id: string, ...can: Array<Permission>): Pass {
  return {
    canvas: canvas.name,
    history: "first",
    person: { id, name: id },
    can: new Set<Permission>(["view", ...can]),
    position: 7,
    endsAt: 100,
  };
}

function scenario(requireAgentApproval = false) {
  const revisions = new Map([
    ["a", 3],
    ["b", 4],
    ["c", 5],
  ]);

  const time = { now: 10, position: 0 };

  const book = openReview({
    canvas,
    requireAgentApproval,
    history: "first",
    moment: () => time,
    target: (node) => {
      const revision = revisions.get(node);

      return revision === undefined ? undefined : { type: "card", revision };
    },
  });

  const author = book.forPass(pass("A", "suggest"));
  const reviewer = book.forPass(pass("B", "approve"));
  const change = { kind: "update", type: "card", node: "a", fields: { title: "Fixed" } } as const;

  return { book, revisions, time, author, reviewer, change };
}

test("a proposal cannot describe a task as a card", () => {
  const review = openReview({
    canvas,
    history: "first",
    moment: () => ({ now: 10, position: 0 }),
    target: () => ({ type: "task", revision: 3 }),
  }).forPass(pass("A", "suggest"));

  expect(() => review.suggest(scenario().change)).toThrow("type");
});

test("a hold answer that arrives after a write cannot attach old changes to the new revision", () => {
  const { author, reviewer, revisions, change } = scenario();
  const publish = author.prepare(change, { note: "Waiting for the hold" });
  revisions.set("a", 8);
  const stale = publish();
  expect(stale.targets).toEqual([{ node: "a", revision: 3 }]);
  expect(stale.status).toBe("outdated");
  expect(() => reviewer.approve(stale.id)).toThrow("outdated");
  expect(publish().id).toBe(stale.id);
});

test("a prepared suggestion still needs a current pass when sent", () => {
  const { author, change, time } = scenario();
  const publish = author.prepare(change);
  time.position = 8;
  expect(() => publish()).toThrow("pass_needed");
});

test("an edit can arrive at any point between preparing a suggestion and reading the decision", () => {
  for (const when of ["before publication", "before decision", "after decision"]) {
    for (const decide of ["approve", "decline"] as const) {
      const { author, reviewer, change, revisions } = scenario();
      const publish = author.prepare(change);

      if (when === "before publication") {
        revisions.set("a", 8);
      }

      const { id } = publish();

      if (when === "before decision") {
        revisions.set("a", 8);
      }

      if (when === "after decision") {
        reviewer[decide](id);
        revisions.set("a", 8);
      } else {
        expect(() => reviewer[decide](id)).toThrow("outdated");
      }

      const result = publish();
      const declined = when === "after decision" && decide === "decline";
      expect(result.id).toBe(id);
      expect(result.status).toBe(declined ? "declined" : "outdated");
      expect(result.decision !== undefined).toBe(when === "after decision");
    }
  }
});

test("requiring approval directs only agents and suggest-only people to review", () => {
  const { book, author, reviewer } = scenario(true);
  const person = pass("A", "edit");
  const agent = { ...person, agent: { id: "bot", name: "Bot" } };
  expect(author.canEdit()).toBe(false);
  expect(reviewer.canEdit()).toBe(false);
  expect(book.forPass(person).canEdit()).toBe(true);
  expect(book.forPass(agent).canEdit()).toBe(false);
  expect(scenario().book.forPass(agent).canEdit()).toBe(true);
});

test("a suggestion keeps the ordered changes and the versions the reviewer sees", () => {
  const { author, reviewer, change, revisions } = scenario();
  const fields = { title: "Fix" };

  const changes = [
    { ...change, fields },
    { ...change, node: "b" },
  ];

  const proposal = author.suggest(changes, { note: "Ready" });
  fields.title = "Different";
  changes.reverse();
  Object.assign(proposal.changes[0] ?? {}, { node: "c" });
  expect(reviewer.read(proposal.id)).toMatchObject({
    status: "open",
    author: "A",
    note: "Ready",
    changes: [{ node: "a", fields: { title: "Fix" } }, { node: "b" }],
    targets: [
      { node: "a", revision: 3 },
      { node: "b", revision: 4 },
    ],
  });
  expect(() => author.approve(proposal.id)).toThrow("not_allowed");
  expect(() => author.decline(proposal.id)).toThrow("not_allowed");
  expect(reviewer.approve(proposal.id)).toMatchObject({
    status: "accepted",
    decision: { by: "B", answer: "approved" },
  });
  expect(() => reviewer.decline(proposal.id)).toThrow();
  revisions.set("c", 8);
  expect(author.read(proposal.id).status).toBe("accepted");
  revisions.set("b", 9);
  expect(author.read(proposal.id)).toMatchObject({
    status: "outdated",
    decision: { by: "B", answer: "approved" },
  });
  expect(() => reviewer.approve(proposal.id)).toThrow();
});

test("a missing target invalidates an open review and a late decision cannot revive it", () => {
  const { author, reviewer, change, revisions } = scenario();
  const { id } = author.suggest(change);
  revisions.delete("a");
  expect(() => reviewer.approve(id)).toThrow("outdated");
  expect(author.read(id).status).toBe("outdated");
  expect(() => author.suggest(change)).toThrow();
});

test("a decline is final; a new suggestion has its own decision", () => {
  const { reviewer, change, book } = scenario();
  const editor = book.forPass(pass("A", "edit"));
  const { id } = editor.suggest(change);
  expect(reviewer.decline(id).status).toBe("declined");
  expect(() => reviewer.approve(id)).toThrow();
  expect(editor.suggest(change).id).not.toBe(id);
});

test("review checks permission, canvas, history, expiry and removal on each call", () => {
  const { author, reviewer, change, book, time } = scenario();
  const { id } = author.suggest(change);
  const other = pass("C", "approve", "suggest");

  for (const wrong of [
    { ...other, history: "older" },
    { ...other, canvas: "another" },
  ]) {
    expect(() => book.forPass(wrong).read(id)).toThrow();
  }

  expect(() => reviewer.suggest(change)).toThrow("not_allowed");
  expect(() => book.forPass(pass("A", "approve")).approve(id)).toThrow("not_allowed");
  time.now = 100;
  expect(() => reviewer.approve(id)).toThrow("pass_needed");
  time.now = 99;
  time.position = 8;
  expect(() => author.read(id)).toThrow("pass_needed");
  expect(() => reviewer.decline(id)).toThrow("pass_needed");
});

test("an agent cannot clear its own review, even with approval rights", () => {
  const { book, reviewer, change } = scenario();

  const agent = book.forPass({
    ...pass("A", "approve", "edit"),
    agent: { id: "bot", name: "Bot" },
  });

  const { id } = agent.suggest(change);
  expect(reviewer.read(id)).toMatchObject({ author: "A", agent: "bot" });
  expect(() => agent.approve(id)).toThrow("not_allowed");
  const other = book.forPass(pass("C", "edit")).suggest(change);
  expect(() => agent.approve(other.id)).toThrow("not_allowed");
  expect(() => book.forPass(pass("D")).approve(other.id)).toThrow("not_allowed");
  expect(reviewer.approve(id).status).toBe("accepted");
});

test("the canvas definition checks suggestions just as it checks edits", () => {
  const { author, change } = scenario();
  expect(() => author.suggest([])).toThrow();
  expect(() => author.suggest({ ...change, fields: { title: 1 } })).toThrow();
  expect(author.suggest(Card.create({ title: "New" })).status).toBe("open");
});
