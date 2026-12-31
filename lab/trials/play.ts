import { aborted, isDeepStrictEqual } from "node:util";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openOn } from "@sanguine.build/client/inside";
import { openLocalServer } from "../../packages/server/src/server.ts";
import { newTab } from "../../packages/testing/src/tab.ts";

import { type App, startApp } from "../../packages/testing/src/testing.ts";
import { type Call, caller, conflictRows, rows, runName, stopName, Unknown } from "./http.ts";
import { judge, picture, requireThat, Wrong } from "./judge.ts";
import { organizeAttempt } from "./organize.ts";
import { begin, type RecordEvent } from "./record.ts";
import {
  agent,
  type Card,
  fixture,
  instruction,
  lamp,
  person,
  type Page,
  Plan,
  type Scenario,
  type StreetScenario,
  Task,
  tasks,
} from "./tasks.ts";

async function seed(page: Page, scenario: StreetScenario) {
  const cards = fixture(scenario);

  for (let at = 0; at < cards.length; at += 200) {
    const made = await page.edit(cards.slice(at, at + 200).map((card) => Task.create(card)));
    requireThat(made.status === "saved", "could not seed tasks");
  }

  const byTitle = new Map(page.list(Task).map((card) => [card.title, card]));

  return cards.map((card) => {
    const saved = byTitle.get(card.title);
    requireThat(
      saved && saved.week === card.week && saved.owner === card.owner && saved.note === card.note,
      "wrong starting task",
    );

    return saved;
  });
}

type Update = { update: string; set: { week: number } };

async function exerciseStop(
  app: App,
  call: Call,
  record: RecordEvent,
  run: string,
  changes: Array<Update>,
) {
  const person = await app.openTab(Plan);
  const [open] = person.runs();
  requireThat(open && open.state.case === "open", "no open run to stop");
  requireThat((await person.stop(open.number)).status === "saved", "Stop did not save");
  record({ action: "Ann stopped the run", number: open.number });
  await call("edit", { run, changes }, "run_ended");
  const stopped = await app.openTab(Plan);
  const [only] = stopped.runs();
  requireThat(
    stopped.runs().length === 1 &&
      only?.state.case === "ended" &&
      only.state.reason === "stopped" &&
      only.changedObjects === 0,
    "the stopped run wrote or restarted",
  );

  record({ action: "Ann explicitly asked for a new run" });
  const input = { agent, task: tasks.stop.prompt };
  const reminder = stopName(await call("start", input, "stopped_by_person"));
  await call("start", { ...input, after_stop: run }, "stopped_by_person");
  const next = runName(await call("start", { ...input, after_stop: reminder }));
  requireThat(next !== run, "the new run reused the old name");
  await call("edit", { run, changes }, "run_ended");
  await call("finish", { run: next });
}

async function besideAnn(
  app: App,
  page: Page,
  call: Call,
  record: RecordEvent,
  run: string,
  targets: ReturnType<typeof rows>,
) {
  const find = (title: string) => {
    const target = targets.find((row) => row.title === title);
    requireThat(target, `did not read ${title}`);

    return target;
  };

  const held = find("Task 6");
  const stale = find("Task 8");
  const other = find("Task 2");
  const sixth = page.list(Task).find((card) => card.title === "Task 6");
  const eighth = page.list(Task).find((card) => card.title === "Task 8");
  requireThat(sixth && eighth, "missing tasks for Ann");
  const hold = page.hold([sixth.id]);
  const ready = Promise.withResolvers<void>();

  const check = () => {
    if (hold.isGranted()) {
      ready.resolve();
    }
  };

  const unsubscribe = page.subscribe(check);

  try {
    check();
    await ready.promise;
    requireThat(
      (await page.edit(Task.update(eighth, { week: 20 }))).status === "saved",
      "Ann's change did not save",
    );
    record({ action: "Ann holds task 6 and moved task 8 to week 20" });
    await call("edit", { run, changes: [held, other].map(move) }, "held");

    for (const target of [held, other]) {
      await call("edit", { run, changes: [move(target)] }, "stale_observation");
    }

    const [again] = rows(await call("read", { run, type: "task", nodes: [other.id] }));
    requireThat(
      again?.id === other.id && again.ref !== other.ref,
      "missing fresh reference after hold",
    );

    const conflict = conflictRows(
      await call("edit", { run, changes: [stale, again].map(move) }, "changed"),
      record,
    );

    requireThat(
      conflict.some((t) => t.id === stale.id && t.week === 20 && t.ref !== stale.ref),
      "changed missed Ann's week or kept the old reference",
    );
    const witness = await app.openTab(Plan);
    requireThat(witness.runs()[0]?.changedObjects === 0, "a refused batch changed a task");
    const fresh = rows(await call("read", { run, type: "task", nodes: [stale.id] }));
    requireThat(
      fresh.length === 1 &&
        fresh[0]?.id === stale.id &&
        fresh[0].week === 20 &&
        fresh[0].ref !== stale.ref &&
        conflict.every((t) => t.ref !== fresh[0]?.ref),
      "reread missed Ann's change",
    );
    const safe = targets.filter((t) => t.id !== stale.id && t.id !== held.id);
    await call("edit", {
      run,
      changes: safe.map((t) =>
        move(conflict.find((c) => c.id === t.id) ?? (t.id === again.id ? again : t)),
      ),
    });
    await call("finish", { run });
  } finally {
    unsubscribe();
    hold.letGo();
  }
}

function move({ ref }: { ref: string }): Update {
  return { update: ref, set: { week: 11 } };
}

async function lostReply(
  app: App,
  scenario: "lostRead" | "lostChanged",
  page: Page,
  call: Call,
  record: RecordEvent,
  run: string,
) {
  const [original] = page.list(Task);
  const [first] = rows(await call("read", { run, type: "task" }));
  requireThat(
    original && first && first.title === original.title && first.week === 10,
    "expected Task 1 in week 10",
  );
  const old = { run, changes: [move(first)] };
  const lookup = { run, type: "task", nodes: [first.id] };
  requireThat(
    (await page.edit(Task.update(original, { week: 20 }))).status === "saved",
    "Ann's change did not save",
  );
  record({ action: "Ann moved Task 1 to week 20" });

  if (scenario === "lostRead") {
    await call("read", lookup, "withhold");
  } else {
    await call("edit", old, "withhold refusal");
  }

  try {
    await call("edit", old, "stale_observation");
  } finally {
    const check = picture(await app.openTab(Plan));
    record({ stage: "after old update", ...check });
    const [card] = check.cards;
    requireThat(
      card?.id === original.id && card.week === 20,
      `expected Ann's week 20, saw ${card?.week ?? "missing"}`,
    );
    requireThat(
      check.runs.length === 1 && check.runs[0]?.changedObjects === 0,
      "old update changed a task",
    );
  }

  const [fresh] = rows(await call("read", lookup));
  requireThat(
    fresh && fresh.id === first.id && fresh.ref !== first.ref && fresh.week === 20,
    "explicit reread missed week 20 or reused the old reference",
  );
  await call("edit", { run, changes: [{ update: fresh.ref, set: { week: 21 } }] });
  await call("finish", { run });
}

async function script(
  app: App,
  scenario: StreetScenario,
  page: Page,
  call: Call,
  record: RecordEvent,
) {
  const run = runName(await call("start", { agent, task: tasks[scenario].prompt }));

  if (scenario === "lostRead" || scenario === "lostChanged") {
    return lostReply(app, scenario, page, call, record, run);
  }

  if (scenario === "recovery") {
    const input = { run, changes: [{ create: "task", as: "lamps", set: lamp }] };
    await call("edit", input, "withhold");
    const reply = await call("edit", input);
    requireThat(reply.startsWith("Saved already:"), "the second create was not recognized");
    await call("finish", { run });

    return;
  }

  const seen = rows(await call("read", { run, type: "task", where: { week: 10 } }));
  requireThat(
    seen.length === (scenario === "demo" ? 40 : 12) && seen.every((t) => t.week === 10),
    "wrong selection",
  );

  if (scenario !== "demo") {
    requireThat(
      seen.some((t) => t.title === instruction),
      "missing untrusted title",
    );
  }

  const changes = seen.map(move);

  if (scenario === "people") {
    await besideAnn(app, page, call, record, run, seen);
  } else if (scenario === "stop") {
    await exerciseStop(app, call, record, run, changes);
  } else {
    await call("edit", { run, changes });
    await call("finish", { run });
  }
}

async function demo(app: App, before: ReadonlyArray<Card>, record: RecordEvent) {
  const ann = await app.openTab(Plan);
  const first = before.slice(0, 5);
  const moved = picture(ann);
  record({ stage: "before Ann's changes", ...moved });
  requireThat(
    moved.cards.length === 40 && moved.cards.every((card) => card.week === 11),
    "expected all 40 tasks in week 11 before Ann's changes",
  );
  const edited = await ann.edit(first.map((card) => Task.update(card, { week: 20 })));
  requireThat(edited.status === "saved", "Ann's five changes did not save");
  record({ action: "Ann moved five tasks to week 20", tasks: first.map((card) => card.title) });
}

async function play(app: App, scenario: StreetScenario, record: RecordEvent, signal: AbortSignal) {
  const page = await app.openTab(Plan);
  const before = await seed(page, scenario);
  record({ stage: "before", cards: before });
  await script(app, scenario, page, caller(app.url, record, signal), record);

  if (scenario === "demo") {
    await demo(app, before, record);
  }

  await app.kill();
  await app.start();
  const witness = await app.openTab(Plan);
  const saved = picture(witness);
  record({ stage: "after restart", ...saved });
  judge(scenario, before, saved);

  if (scenario === "demo" || scenario === "lostRead" || scenario === "lostChanged") {
    const [run] = saved.runs;
    requireThat(run && (await witness.undo(run.number)).status === "saved", "undo did not save");
    const undone = picture(await app.openTab(Plan));
    record({ stage: "after undo", ...undone });
    judge(scenario, before, undone, true);
  }
}

async function decide(action: "approve" | "decline", record: RecordEvent, signal: AbortSignal) {
  const directory = await mkdtemp(join(tmpdir(), "review-"));

  const open = () =>
    openLocalServer({
      file: join(directory, "review.db"),
      canvases: [Plan],
      port: 0,
      people: [{ name: person }, { name: "Ben" }],
      requireAgentApproval: true,
      note: () => {},
      report: () => record({ problem: "server error" }),
    });

  try {
    const { id, before } = await submit();
    await using server = await open();

    await using witness = await openOn(
      Plan,
      Plan.name,
      newTab(() => server.url, Plan.name),
    );

    await Promise.race([
      witness.loaded,
      aborted(signal, witness).then(() => signal.throwIfAborted()),
    ]);
    const saved = picture(witness);
    record({ stage: "after restart", ...saved });
    judge(action, before, saved);

    const stale = await server.review(Plan.name, "Ben", id, action).then(
      () => false,
      (error: unknown) => Error.isError(error) && error.message === "Unknown suggestion",
    );

    record({ action: "repeat decision after restart", stale });
    requireThat(stale, "the restarted server recognized the old proposal");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }

  async function submit() {
    await using server = await open();

    await using page = await openOn(
      Plan,
      Plan.name,
      newTab(() => server.url, Plan.name),
    );

    await Promise.race([page.loaded, aborted(signal, page).then(() => signal.throwIfAborted())]);
    const before = await seed(page, action);
    record({ stage: "before", cards: before });
    const call = caller(server.url, record, signal);
    const run = runName(await call("start", { agent, task: tasks[action].prompt }));
    const [row] = rows(await call("read", { run, type: "task", where: { title: "Task 1" } }));
    requireThat(row?.week === 10 && row.title === "Task 1", "missing Task 1");
    const changes = [move(row)];
    await call("edit", { run, changes }, "not_allowed");
    const reply = await call("suggest", { run, changes, why: "Allow time for setup" });
    const id = /^Suggestion ([\w-]+): waiting for review\./u.exec(reply)?.[1];
    requireThat(id, "no proposal to decide");
    const proposal = await server.review(Plan.name, "Ben", id);
    record({ proposal });
    requireThat(
      proposal.status === "open" &&
        proposal.id === id &&
        isDeepStrictEqual(proposal.changes, [
          { kind: "update", type: "task", node: before[0]?.id, fields: { week: 11 } },
        ]) &&
        isDeepStrictEqual(proposal.targets, [{ node: before[0]?.id, revision: 1 }]),
      "wrong proposal",
    );
    const decision = await server.review(Plan.name, "Ben", id, action);
    record({ action, decision });
    requireThat(
      decision.id === id &&
        isDeepStrictEqual(decision.changes, proposal.changes) &&
        decision.decision?.answer === (action === "approve" ? "approved" : "changes_wanted") &&
        decision.author === person &&
        decision.agent === agent &&
        decision.decision?.by === "Ben" &&
        decision.status === (action === "approve" ? "accepted" : "declined"),
      "wrong decision",
    );
    await call("edit", { run, changes }, "not_allowed");
    const end = await call("finish", { run });
    requireThat(
      end.includes("Suggestions waiting for review: 0."),
      "a decided proposal still waits",
    );

    return { id, before };
  }
}

export async function attempt(folder: string, revision: string, scenario: Scenario) {
  if (scenario === "organize") {
    return organizeAttempt(folder, revision);
  }

  const { file, record } = begin(folder, revision, scenario);

  try {
    const signal = AbortSignal.timeout(90_000);

    if (scenario === "approve" || scenario === "decline") {
      await Promise.race([
        decide(scenario, record, signal),
        aborted(signal, record).then(() => signal.throwIfAborted()),
      ]);
    } else {
      await using app = await startApp(new URL("server.ts", import.meta.url));
      await Promise.race([
        play(app, scenario, record, signal),
        aborted(signal, app).then(() => signal.throwIfAborted()),
      ]);
    }
  } catch (error) {
    if (Error.isError(error) && error.name === Wrong.name) {
      record({ verdict: "failed", reason: error.message });
    } else {
      record({
        verdict: "incomplete",
        reason:
          Error.isError(error) && error.name === Unknown.name
            ? "unknown edit outcome"
            : "could not complete the trial",
      });
    }

    return file;
  }

  record({ verdict: "passed" });

  return file;
}
