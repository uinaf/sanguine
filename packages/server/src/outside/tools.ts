import { createHash, randomBytes } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

import type { EditResult } from "@sanguine.build/client/canvas";
import { reviewState } from "@sanguine.build/client/inside";
import { InvalidSuggestion } from "@sanguine.build/room";
import type { AnyCanvas, AnyNode, NodeId, StoredValue } from "@sanguine.build/core/define";
import { describeFields } from "@sanguine.build/core/inside";
import {
  array,
  boolean,
  custom,
  type InferOutput,
  instance,
  is,
  looseObject,
  maxBytes,
  maxLength,
  minLength,
  null_,
  number,
  object,
  optional,
  pipe,
  record,
  safeParse,
  strictObject,
  string,
  union,
  unknown,
} from "valibot";

import { call, nameBytes, outside, taskBytes } from "../budget.ts";
import { endsWithin } from "../host.ts";
import {
  type Asked,
  nodeOf,
  StaleObservation,
  TooManyNodes,
  typeOf,
  type Written,
  writeAll,
  WrongCall,
} from "./changes.ts";
import type { openReviews } from "./reviews.ts";
import type { Known } from "./short-ids.ts";
import {
  type Answer,
  asData,
  countsOf,
  done,
  endUnconfirmed,
  invalid,
  isData,
  notKnown,
  refused,
  runEnded,
} from "./say.ts";
import { currentTally, type OutsideRuns, type Work } from "./work.ts";

const Value = union(
  [null_(), boolean(), number(), string()],
  "must be a text, a number, true, false or null",
);

const Word = pipe(string(), maxLength(call.wordChars));
const Values = record(Word, Value);
const Name = pipe(string(), maxLength(40));
const name = (most: number) => pipe(string(), minLength(1), maxBytes(most));

export const changeForms =
  'Use one of these change forms: {"create":"<type>","as":"<name>","set":{...}}, {"update":"<ref>","set":{...}}, {"remove":"<ref>"}.';

const StrictChange = union([
  strictObject({ create: Word, as: name(nameBytes), set: Values }),
  strictObject({ update: Word, set: Values }),
  strictObject({ remove: Word }),
]);

const AnyValueSchema = union([
  string(),
  number(),
  boolean(),
  null_(),
  array(unknown()),
  looseObject({}),
]);

type AnyValue = InferOutput<typeof AnyValueSchema>;

const AnyChange = looseObject({
  create: optional(AnyValueSchema),
  as: optional(AnyValueSchema),
  update: optional(AnyValueSchema),
  remove: optional(AnyValueSchema),
  set: optional(AnyValueSchema),
});

const isObject = (value: AnyValue | undefined): boolean =>
  is(looseObject({}), value) && !is(array(unknown()), value);

const kindOf = (value: AnyValue | undefined): string => {
  if (is(string(), value)) {
    return "a text";
  }

  if (is(number(), value)) {
    return "a number";
  }

  if (is(boolean(), value)) {
    return "true or false";
  }

  if (value === null) {
    return "null";
  }

  return is(array(unknown()), value) ? "an array" : "an object";
};

const quoted = (keys: ReadonlyArray<string>): string => keys.map((key) => `"${key}"`).join(", ");

function explainChange(change: InferOutput<typeof AnyChange>): string {
  const keys = Object.keys(change);
  const has = (key: string) => Object.hasOwn(change, key);
  const extra = (allowed: ReadonlyArray<string>) => keys.filter((key) => !allowed.includes(key));

  if (has("create")) {
    if (!is(string(), change.create)) {
      return `"create" must be a type name, not ${kindOf(change.create)}.`;
    }

    if (!is(Word, change.create)) {
      return `"create" must be a type name of at most ${call.wordChars} characters.`;
    }

    if (!has("as")) {
      return '"as" is missing.';
    }

    if (!is(string(), change.as) || change.as === "") {
      return '"as" must be a non-empty name.';
    }

    const unknownKeys = extra(["create", "as", "set"]);

    if (unknownKeys.length > 0) {
      return `unknown key ${quoted(unknownKeys)}; use only create, as and set.`;
    }

    if (!has("set")) {
      return '"set" is missing.';
    }

    if (!isObject(change.set)) {
      return '"set" must be an object of fields.';
    }

    if (!is(Values, change.set)) {
      return '"set" has a value that is not text, number, true, false or null.';
    }

    return "has a wrong value.";
  }

  if (has("update")) {
    if (!is(string(), change.update)) {
      return `"update" must be a text ref, not ${kindOf(change.update)}.`;
    }

    if (!is(Word, change.update)) {
      return `"update" must be a text ref of at most ${call.wordChars} characters.`;
    }

    const unknownKeys = extra(["update", "set"]);

    if (unknownKeys.length > 0) {
      return `unknown key ${quoted(unknownKeys)}; use only update and set.`;
    }

    if (!has("set")) {
      return '"set" is missing.';
    }

    if (!isObject(change.set)) {
      return '"set" must be an object of fields.';
    }

    if (!is(Values, change.set)) {
      return '"set" has a value that is not text, number, true, false or null.';
    }

    return "has a wrong value.";
  }

  if (has("remove")) {
    if (!is(string(), change.remove)) {
      return `"remove" must be a text ref, not ${kindOf(change.remove)}.`;
    }

    if (!is(Word, change.remove)) {
      return `"remove" must be a text ref of at most ${call.wordChars} characters.`;
    }

    const unknownKeys = extra(["remove"]);

    if (unknownKeys.length > 0) {
      return `"remove" takes no other keys; found ${quoted(unknownKeys)}.`;
    }

    return "has a wrong value.";
  }

  const found = keys.length > 0 ? `; found ${quoted(keys)}` : "";

  return `needs "create", "update" or "remove"${found}.`;
}

const Change = custom<Asked>(
  (input) => is(StrictChange, input),
  (issue) => {
    const parsed = safeParse(AnyChange, issue.input);

    return parsed.success && !is(array(unknown()), issue.input)
      ? explainChange(parsed.output)
      : "must be an object with create, update or remove.";
  },
);

const Changes = pipe(array(Change), minLength(1), maxLength(call.changes));

export const inputs = {
  start: strictObject({
    agent: name(nameBytes),
    task: name(taskBytes),
    after_stop: optional(Name),
  }),
  read: strictObject({
    run: Name,
    type: Word,
    where: optional(Values, {}),
    nodes: optional(pipe(array(Word), maxLength(call.nodes))),
    after: optional(Word),
    place: optional(boolean(), false),
  }),
  edit: strictObject({ run: Name, changes: Changes }),
  suggest: strictObject({ run: Name, changes: Changes, why: name(taskBytes) }),
  finish: strictObject({ run: Name }),
};

type Input<Tool extends keyof typeof inputs> = InferOutput<(typeof inputs)[Tool]>;

export const descriptions = {
  start:
    "Start a run with your agent name and task. After a Stop, ask the person before sending after_stop.",
  read: `Read rows as [node,type,values,ref]. Use node only for nodes and after. Each row replaces its previous ref. Read with place:true to move, resize or remove a node. ${isData}`,
  edit: "Use the latest ref for update or remove. Moving, resizing or removing requires a row with position and size. Ask for place:true when reading. Read each saved node again before editing it. A stale reference refuses the entire call. A changed reply can include new [node,type,values,ref] rows with the same columns. Reconsider before using the new references.",
  suggest:
    "Propose changes for another person to review. Use the same changes and fresh refs as edit. Give a reason in why. Approval records a decision. It never applies the changes.",
  finish: "End the run and report saved changes, suggestions and unknown outcomes.",
};

export type At = {
  readonly visit?: ReturnType<typeof openReviews>["visit"];
  readonly runs: OutsideRuns;
  readonly canvas: AnyCanvas;
  readonly person: string;
  readonly editMs?: number;
  readonly waitForHold?: (signal: AbortSignal) => Promise<void>;
};

const Made = object({ id: string() });
const isId = (id: string): id is NodeId => id !== "";
const placeNames = ["x", "y", "width", "height"];

const valuesOf = (node: object): ReadonlyMap<string, StoredValue> => new Map(Object.entries(node));

const describeType = (type: AnyNode, count: number): string =>
  [
    `Type "${type.name}", ${count} ${count === 1 ? "node" : "nodes"}. Its fields:`,
    ...describeFields(type).map(
      (field) =>
        `- ${field.name}: ${field.rules}${field.hasDefault ? ". A new node can go without it" : ""}`,
    ),
  ].join("\n");

function editExample(canvas: AnyCanvas): string | undefined {
  const type = canvas.nodes[0];

  if (!type) {
    return undefined;
  }

  const [field] = describeFields(type);
  const set = field ? { [field.name]: "<value>" } : {};

  return `Example edit (not ready to send; replace <run>, <ref>, <name> and <value>): ${JSON.stringify(
    {
      run: "<run>",
      changes: [
        { update: "<ref>", set },
        { create: type.name, as: "<name>", set },
      ],
    },
  )}`;
}

export async function start({ runs, canvas, person }: At, input: Input<"start">): Promise<Answer> {
  const { agent, task, after_stop: afterStop } = input;
  const started = await runs.start(canvas, { agent, person, task, afterStop });

  switch (started.tag) {
    case "started": {
      const { live, name: run } = started.work;
      const example = editExample(canvas);

      return done(
        `Your run is ${run}. Give it with each call.`,
        `People see your name and your task. They can stop you at any time.`,
        `The canvas "${canvas.name}" has these types of node:`,
        ...canvas.nodes.map((type) => describeType(type, live.list(type).length)),
        "Each node also has x, y, width and height, in pixels. Read only what you need.",
        descriptions.edit,
        changeForms,
        ...(example === undefined ? [] : [example]),
        descriptions.suggest,
      );
    }

    case "stopped":
      return refused(
        "Not started: stopped_by_person. A person stopped or undid your last work here.",
        "Now: Do not go on by yourself. Tell the person you work for, and ask.",
        `Only when they tell you to go on, call start again with "after_stop": "${started.stop}".`,
      );
    case "too_many":
      return refused(
        `Not started: too_many_runs. ${outside.open} runs of agents are open on this server.`,
        "Now: Finish one of yours, or try again later.",
      );
    case "late":
      return refused(
        "Not known: unavailable. The canvas did not answer in time. A run may still appear on the canvas.",
        "Now: Ask the person you work for to check the runs before starting again.",
      );
    case "failed":
      return refused(
        `Not started: unavailable. ${started.message}`,
        "Now: Tell the person you work for.",
      );
  }
}

function rowOf({ type, short }: Known, node: object, place: boolean) {
  const values = valuesOf(node);
  const names = [...describeFields(type).map((field) => field.name), ...(place ? placeNames : [])];
  const fields = Object.fromEntries(names.map((each) => [each, values.get(each) ?? null]));
  const ref = `${short}.${randomBytes(16).toString("base64url")}`;

  const digest = createHash("sha256").update(JSON.stringify(fields)).digest("base64");

  return { text: JSON.stringify([short, type.name, fields, ref]), ref, place, digest };
}

function show(work: Work, known: Known, row: ReturnType<typeof rowOf>): string {
  known.observation = {
    ref: row.ref,
    place: row.place,
    digest: row.digest,
    position: reviewState(work.live).position,
  };
  work.canvas.get(known.type, known.id);

  return row.text;
}

function readNodes(work: Work, input: Input<"read">): Answer {
  if (work.sending || work.live.saveState().waiting > 0) {
    return refused(
      "Not done: busy. The canvas may show an edit that the server has not saved.",
      "Now: Wait and call read again. Do not repeat the edit.",
    );
  }

  const { where, nodes: wanted, after, place } = input;
  const type = typeOf(work.definition, input.type);
  const names = [...type["~definition"].fields.keys()];

  const unknown = Object.keys(where).find(
    (each) => !names.includes(each) && !placeNames.includes(each),
  );

  if (unknown !== undefined) {
    throw new WrongCall(`${type.name} has no field ${unknown}. It has: ${names.join(", ")}.`);
  }

  const only = wanted && new Set(wanted.map((short) => nodeOf(work, short).id));
  const last = after === undefined ? "" : nodeOf(work, after).id;

  const found = work.live
    .list(type)
    .filter((node) => {
      const values = valuesOf(node);

      return (
        only?.has(node.id) !== false &&
        Object.entries(where).every(([field, value]) => values.get(field) === value)
      );
    })
    .toSorted((one, other) => (one.id < other.id ? -1 : 1));

  const rows: Array<string> = [];
  const rest = found.filter(({ id }) => id > last);
  let bytes = 0;
  let lastShort = "";

  for (const { id } of rest.slice(0, call.nodes)) {
    const known = work.nodes.add(type, id);
    const node = work.live.get(type, id);

    if (known === undefined) {
      if (rows.length === 0) {
        return refused(
          `Not done: too_much_read. This run has met ${call.runNodes} nodes, and it can meet no more.`,
          "Now: Work with the nodes that you know, or finish, start again and read less with where.",
        );
      }

      break;
    }

    if (node === undefined) {
      continue;
    }

    const row = rowOf(known, node, place);

    bytes += Buffer.byteLength(row.text);

    if (bytes > call.answerBytes && rows.length > 0) {
      break;
    }

    rows.push(show(work, known, row));
    lastShort = known.short;
  }

  const gone = wanted?.filter((short) => work.live.get(type, nodeOf(work, short).id) === undefined);
  const leftOut = work.live.leftOut(type);

  return done(
    `${found.length} nodes fit. ${rows.length} of them are here.`,
    ...(rows.length < rest.length && lastShort !== ""
      ? [`There are more. Call read again with "after": "${lastShort}".`]
      : []),
    ...(gone === undefined || gone.length === 0
      ? []
      : [`Gone, or of another type: ${gone.join(", ")}.`]),
    ...(leftOut === 0
      ? []
      : [`${leftOut} nodes of this type cannot be shown, because they do not fit it.`]),
    descriptions.read,
    asData(rows),
  );
}

function loseSight(work: Work, news: Written["news"]): Answer {
  work.tally.unknown += 1;

  for (const { as } of news) {
    work.unsure.add(as);
  }

  return notKnown(work.over !== undefined);
}

function changed(work: Work, asked: Input<"edit">["changes"]): Answer {
  const refs = new Set(
    asked.flatMap((each) =>
      "create" in each ? [] : ["update" in each ? each.update : each.remove],
    ),
  );

  const rows: Array<string> = [];
  const more: Array<string> = [];
  let tooLarge = false;
  let bytes = 0;

  for (const ref of refs) {
    const known = nodeOf(work, ref.split(".", 1)[0] ?? "");
    const { observation, short, type, id } = known;
    const node = work.live.get(type, id);

    if (observation?.ref !== ref || node === undefined) {
      more.push(short);
      continue;
    }

    const row = rowOf(known, node, observation.place);

    if (row.digest === observation.digest) {
      more.push(short);
      continue;
    }

    const size = Buffer.byteLength(row.text);

    if (bytes + size > call.answerBytes) {
      tooLarge = true;
      more.push(short);
      continue;
    }

    rows.push(show(work, known, row));
    bytes += size;
  }

  return refused(
    "Not saved: changed. Nothing of this call was saved.",
    ...(rows.length === 0 ? [] : [descriptions.read, asData(rows)]),
    ...(tooLarge ? ["Some rows did not fit in this reply."] : []),
    ...(more.length === 0 ? [] : [`Read these nodes separately: ${more.join(", ")}.`]),
    "Now: Reconsider the task with a fresh reference for each target.",
  );
}

async function finishEdit(
  work: Work,
  { changes, news, old }: Written,
  asked: Input<"edit">["changes"],
  answer: EditResult<ReadonlyArray<unknown>>,
): Promise<Answer> {
  if (answer.status === "refused") {
    if (answer.id !== null && work.over === undefined) {
      await work.drop(answer.id);
    }

    if (work.over !== undefined) {
      return runEnded({ why: work.over, tally: work.tally });
    }

    if (answer.code === "changed") {
      return changed(work, asked);
    }

    return refused(
      `Not saved: ${answer.code}. Nothing of this call was saved.`,
      asData([JSON.stringify(answer.message)]),
      `Now: ${answer.next}`,
    );
  }

  if (answer.status === "undecided") {
    return loseSight(work, news);
  }

  work.tally.saved += asked.length - old.length;

  const made = news.flatMap(({ as, at, type }) => {
    const node = answer.nodes[at];

    if (!is(Made, node) || !isId(node.id)) {
      return [];
    }

    const known = work.nodes.add(typeOf(work.definition, type), node.id);

    work.made.set(as, known?.short ?? "");

    return [
      known === undefined
        ? `${as} (you know too many nodes to change it)`
        : `${as} = ${known.short}`,
    ];
  });

  return done(
    `Saved: ${asked.length - old.length} ${asked.length - old.length === 1 ? "change" : "changes"}.`,
    ...(made.length === 0 ? [] : [`New nodes: ${made.join(", ")}.`]),
    ...(old.length === 0 ? [] : [`An earlier call made these already: ${old.join(", ")}.`]),
    ...(changes.some(({ kind }) => kind === "create" || kind === "remove")
      ? ["This run made or removed nodes, so nobody can undo it as a whole."]
      : []),
  );
}

const stillWaits = refused(
  "Not known yet: the server has not answered your last edit. It can still be saved.",
  "Matching values cannot prove who saved them. Do not send it again. Report the uncertain outcome.",
);

const waitForHold = (signal: AbortSignal) =>
  sleep(outside.heldMs, undefined, { signal }).catch((error: unknown) => {
    if (!signal.aborted) {
      throw error;
    }
  });

function stale(short: string): Answer {
  return refused(
    `Not saved: stale_observation. Read ${short} again before updating or removing it.`,
    "Nothing of this call was saved. Decide again with the new values and use the latest ref.",
  );
}

function heldReply(blockers: ReadonlyArray<string>): Answer {
  return refused(
    "Not saved: held. Nothing of this call was saved.",
    ...(blockers.length === 0
      ? ["The refusal did not identify a submitted node."]
      : [
          "These nodes were held when the edit was refused. Others may have been held too.",
          isData,
          asData([JSON.stringify(blockers)]),
        ]),
    "Now: Read each node you still want to edit with its type. Reconsider the task and use the new refs.",
  );
}

function send(
  work: Work,
  asked: Input<"edit">["changes"],
  wait: typeof waitForHold,
): Promise<Answer> {
  const written = writeAll(work, asked);

  if (written.changes.length === 0) {
    return Promise.resolve(
      done(
        "Saved already: an earlier call made these nodes.",
        ...written.old.map((as) => `${as} = ${work.made.get(as)}`),
      ),
    );
  }

  const targets = asked.flatMap((each) => {
    if ("create" in each) {
      return [];
    }

    const ref = "update" in each ? each.update : each.remove;

    return [{ target: nodeOf(work, ref.split(".", 1)[0] ?? ""), ref }];
  });

  const retire = () => {
    for (const { target, ref } of targets) {
      if (target.observation?.ref === ref) {
        delete target.observation;
      }
    }
  };

  const submit = async () => {
    work.sending = true;

    try {
      return await work.canvas.edit(written.changes);
    } finally {
      work.sending = false;
    }
  };

  return submit()
    .then(async (answer) => {
      if (answer.status !== "refused") {
        retire();
      }

      if (answer.status === "refused" && answer.code === "held") {
        retire();
        const held = new Set<string>(answer.held?.map(({ node }) => node));
        const blockers = new Set<string>();

        for (const { target } of targets) {
          if (held.has(target.id)) {
            blockers.add(target.short);
          }
        }

        if (answer.id !== null && work.over === undefined) {
          await work.drop(answer.id);
        }

        await wait(work.ending.signal);

        if (work.over !== undefined) {
          return runEnded({ why: work.over, tally: work.tally });
        }

        const newer = targets.find(({ target }) => target.observation !== undefined);

        return newer === undefined
          ? heldReply([...blockers].slice(0, outside.heldNodes))
          : stale(newer.target.short);
      }

      return finishEdit(work, written, asked, answer);
    })
    .catch((error: unknown) => {
      retire();
      work.report(new Error("nobody knows the end of an edit", { cause: error }));

      return loseSight(work, written.news);
    });
}

async function editNodes(
  work: Work,
  { changes: asked }: Input<"edit">,
  editMs: number = outside.editMs,
  wait = waitForHold,
): Promise<Answer> {
  while (work.saving !== undefined) {
    if (!(await endsWithin(editMs, work.saving))) {
      return refused(
        "Not done: busy. The server has not answered your edit before this one. This call did nothing.",
        "Now: Wait a minute, then read again and call edit again.",
      );
    }
  }

  if (work.over !== undefined) {
    return runEnded({ why: work.over, tally: work.tally });
  }

  const answered = send(work, asked, wait);

  const clear = () => {
    work.saving = undefined;
  };

  work.saving = answered.then(clear, clear);

  return (await endsWithin(editMs, answered)) ? answered : stillWaits;
}

function withRun(
  { runs, canvas, person }: At,
  run: string,
  work: (open: Work) => Answer | Promise<Answer>,
): Answer | Promise<Answer> {
  const found = runs.find(canvas, person, run);

  if (found === undefined) {
    return refused(
      `Not done: no_such_run. Nobody knows an open run ${run} of yours. Perhaps the server has started again.`,
      "Now: Call start. If it says that a person stopped you, do what it tells you.",
    );
  }

  return "why" in found ? runEnded(found) : work(found);
}

export const read = (at: At, input: Input<"read">) =>
  withRun(at, input.run, (work) => readNodes(work, input));

export const edit = (at: At, input: Input<"edit">) =>
  withRun(at, input.run, (work) => editNodes(work, input, at.editMs, at.waitForHold));

export const suggest = (at: At, input: Input<"suggest">) =>
  withRun(at, input.run, async (work) => {
    const { visit } = at;

    if (!visit) {
      return refused("Not suggested: unavailable. This server has no review book.");
    }

    const body = JSON.stringify(input);

    if (!input.why.trim() || Buffer.byteLength(body) > outside.suggestionBytes) {
      return invalid(
        `Give a reason and keep the proposal within ${outside.suggestionBytes} bytes.`,
      );
    }

    const key = createHash("sha256").update(body).digest("hex");
    const sender = { id: work.agent, agent: { personId: work.person } };

    try {
      const { consult, room } = await visit(work.definition, sender, work.live);

      const record = consult((book, target) => {
        if (work.over || work.saving) {
          throw new Error("busy");
        }

        if (work.room !== room) {
          work.room = room;
          work.suggestions.clear();
        }

        const previous = work.suggestions.get(key);

        if (previous) {
          return book.read(previous);
        }

        const written = writeAll(work, input.changes);

        if (written.old.length > 0) {
          throw new WrongCall("Choose a new name for each proposed create. Nothing was suggested.");
        }

        for (const change of input.changes) {
          if ("create" in change) {
            continue;
          }

          const ref = "update" in change ? change.update : change.remove;
          const known = nodeOf(work, ref.split(".", 1)[0] ?? "");
          const current = target(known.id);

          if (!current || !known.observation || current.revision > known.observation.position) {
            throw new StaleObservation(known.short);
          }
        }

        const proposal = book.suggest(written.changes, { note: input.why });
        work.suggestions.set(key, proposal.id);
        work.tally.submitted = (work.tally.submitted ?? 0) + 1;

        return proposal;
      });

      work.waiting = () => {
        if (room.aborted) {
          return { count: 0 };
        }

        const count = (read: typeof consult) =>
          read(
            (book) =>
              Array.from(work.suggestions.values()).filter((id) => book.read(id).status === "open")
                .length,
          );

        try {
          return { count: count(consult) };
        } catch (error) {
          if (!Error.isError(error) || error.message !== "pass_needed") {
            throw error;
          }
        }

        return {
          renewed: visit(work.definition, sender, work.live).then((fresh) =>
            fresh.room === room ? count(fresh.consult) : 0,
          ),
        };
      };

      return done(
        `Suggestion ${record.id}: ${record.status === "open" ? "waiting for review" : record.status}. No changes were saved.`,
        "Give this ID to the reviewer. The server forgets suggestions when the room closes.",
      );
    } catch (error) {
      if (work.over) {
        return runEnded({ why: work.over, tally: currentTally(work) });
      }

      if (is(instance(InvalidSuggestion), error)) {
        return invalid("Not suggested: invalid changes.", isData, asData([error.message]));
      }

      if (
        Error.isError(error) &&
        ["busy", "not_allowed", "pass_needed", "review_full"].includes(error.message)
      ) {
        return refused(`Not suggested: ${error.message}. Nothing was saved.`);
      }

      if (
        is(instance(WrongCall), error) ||
        is(instance(StaleObservation), error) ||
        is(instance(TooManyNodes), error)
      ) {
        throw error;
      }

      work.report(new Error("Could not submit a suggestion", { cause: error }));

      return refused("Not suggested: check the changes and read again.");
    }
  });

export const finish = (at: At, input: Input<"finish">) =>
  withRun(at, input.run, async (work) => {
    const isSaid = await at.runs.finish(work);

    return isSaid
      ? done(`Your work has ended. ${countsOf(work.tally)}`)
      : endUnconfirmed(currentTally(work));
  });

/** A wrong call is an answer too, because the agent can put it right. */
export async function answered(work: () => Answer | Promise<Answer>): Promise<Answer> {
  try {
    return await work();
  } catch (error) {
    if (is(instance(StaleObservation), error)) {
      return stale(error.message);
    }

    if (is(instance(TooManyNodes), error)) {
      return refused(
        `Not done: too_many_nodes. This run can meet ${call.runNodes} nodes, and this call did nothing.`,
        "Now: Finish, start again, and go on from there.",
      );
    }

    if (!is(instance(WrongCall), error)) {
      throw error;
    }

    return error.isGone
      ? refused(
          `Not saved: missing. ${error.message} Nothing of this call was saved.`,
          "Now: Call edit again without it.",
        )
      : invalid(`Not done: invalid. ${error.message}`, "Now: Correct the call.");
  }
}
