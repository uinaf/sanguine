import {
  changeServer,
  listenerOf,
  send,
  slip,
  spend,
  stepDown,
  take,
  withJournal,
  withPage,
  withServer,
  withStory,
} from "./change.ts";
import type { Steps } from "./change.ts";
import { otherEditOf } from "./pages.ts";
import { isEdit, newServer, serverNames } from "./state.ts";
import type {
  Copy,
  Entry,
  Log,
  Looked,
  LookUp,
  Message,
  Request,
  Rules,
  ServerName,
  State,
  UpServer,
  View,
} from "./state.ts";

export const serverSteps = (rules: Rules, state: State): Steps =>
  serverNames.flatMap((name) => {
    const server = state.servers[name];

    return server.phase === "down"
      ? claims(rules, state, name)
      : [
          ...crashes(state, name),
          ...others(rules, state, name, server),
          ...takesMessages(rules, state, name, server),
        ];
  });

const claims = (rules: Rules, state: State, name: ServerName): Steps => {
  const { journal, servers } = state;

  const isOwned = serverNames.some((each) => {
    const server = servers[each];

    return (
      server.phase === "serving" &&
      server.fence === journal.fence &&
      server.history === journal.history
    );
  });

  if (isOwned && state.story.left.takeover === 0) {
    return [];
  }

  const claimed = withJournal(isOwned ? spend(state, "takeover") : state, {
    fence: journal.fence + 1,
    unsure: null,
  });

  return [
    { name: `${name} claims`, next: withServer(claimed, name, newServer(rules, claimed.journal)) },
  ];
};

const crashes = (state: State, name: ServerName): Steps =>
  state.story.left.crash > 0
    ? [{ name: `${name} crashes`, next: stepDown(spend(state, "crash"), name) }]
    : [];

const others = (rules: Rules, state: State, name: ServerName, server: UpServer): Steps => {
  const { journal, story } = state;
  const isOwner = server.fence === journal.fence && server.history === journal.history;

  if (!isOwner) {
    return [{ name: `${name} hears that it is not the owner`, next: stepDown(state, name) }];
  }

  if (server.open) {
    return [];
  }

  const save = (from: State, entry: Entry): State => {
    const isForgetting = entry === "forget";
    const log: Log = [...from.journal.log, entry];

    return changeServer(withJournal(from, { log }), name, {
      log,
      refused: isForgetting ? [] : server.refused,
      looked:
        rules.looksBeside ||
        !rules.has("a look-up counts only with what the server has stored since")
          ? server.looked
          : [],
    });
  };

  const steps: Array<Steps[number]> = [];
  const entry = rules.others[story.othersSaved];

  if (entry) {
    steps.push({
      name: `${name} saves an entry of Bo: ${entry}`,
      next: save(withStory(state, { othersSaved: story.othersSaved + 1 }), entry),
    });
  }

  const other = state.pages["page 1"]?.at === name ? otherEditOf(state) : null;

  if (other) {
    steps.push({
      name: `${name} saves another edit of page 1`,
      next: save(other.state, `other ${other.floor}`),
    });
  }

  if (story.left.forget > 0) {
    steps.push({
      name: `${name} forgets every client`,
      next: save(spend(state, "forget"), "forget"),
    });
  }

  if (story.left.cut > 0 && journal.start <= journal.log.length) {
    steps.push({
      name: `${name} moves the start of the log to ${journal.start + 1}`,
      next: withJournal(spend(state, "cut"), { start: journal.start + 1 }),
    });
  }

  const lastId = rules.has("an edit id goes only after the start of the log has passed it")
    ? journal.start - 1
    : Math.min(journal.start, journal.log.length);

  if (story.left.dropId > 0 && server.knowsAfter < server.log.length) {
    steps.push({
      name: `${name} forgets the edit id of entry ${server.knowsAfter + 1}`,
      next: changeServer(spend(state, "dropId"), name, { knowsAfter: server.knowsAfter + 1 }),
    });
  }

  if (rules.budget.cut > 0 && journal.firstId <= lastId) {
    steps.push({
      name: `${name} deletes entry ${journal.firstId} with its edit id`,
      next: withJournal(state, { firstId: journal.firstId + 1 }),
    });
  }

  return steps;
};

/** The first entry that nobody has deleted and that is this edit. */
export const findIn = ({ log, firstId }: Copy, madeAt: number): number | null => {
  const at = log.findIndex((entry, index) => index + 1 >= firstId && entry === `edit @${madeAt}`);

  return at === -1 ? null : at + 1;
};

const takesMessages = (rules: Rules, state: State, name: ServerName, server: UpServer): Steps =>
  state.messages
    .filter((message) => message.server === name)
    .flatMap((message) => {
      if (rules.looksBeside) {
        return [
          ...looksBeside(rules, state, name, server, message),
          ...(server.open ? [] : decidesTwo(rules, state, name, server, message)),
        ];
      }

      if (message.kind === "question") {
        return looks(rules, state, name, server, message, "answers");
      }

      return server.open
        ? []
        : [
            ...looks(rules, state, name, server, message, "decides"),
            ...decidesTwo(rules, state, name, server, message),
          ];
    });

const labelOf = ({ page, kind, connection, number }: Message): string =>
  `the ${kind} of ${page} (connection ${connection}, number ${number})`;

const looks = (
  rules: Rules,
  state: State,
  name: ServerName,
  server: UpServer,
  message: Message,
  verb: string,
): Steps => {
  const label = labelOf(message);

  if (!rules.has("a server looks into the log before it decides") && message.kind === "edit") {
    const { start } = state.journal;
    const blind: LookUp = { position: null, start, head: server.log.length };

    return [
      {
        name: `${name} ${verb} ${label}`,
        next: handle(rules, state, name, server, message, blind),
      },
    ];
  }

  const looked = server.looked.find((each) => isSame(each.message, message));

  if (looked?.result) {
    const others = server.looked.filter((each) => each !== looked);

    return [
      {
        name: `${name} ${verb} ${label}`,
        next: handle(rules, state, name, { ...server, looked: others }, message, looked.result),
      },
    ];
  }

  const copies: ReadonlyArray<readonly [from: string, copy: Copy]> = [
    ["", state.journal],
    ...(rules.canAskOldCopy && state.story.oldCopy
      ? [[" after a look into an older copy", state.story.oldCopy] as const]
      : []),
  ];

  return copies.flatMap(([from, copy]) => {
    const isOther = copy.history !== server.history && rules.has("a look-up checks the history");

    const isBehind = copy.log.length < server.log.length && rules.has("a look-up checks the head");

    if (isOther || isBehind) {
      return [];
    }

    const result: LookUp = {
      position: findIn(copy, message.madeAt),
      start: copy.start,
      head: copy.log.length,
    };

    if (
      (result.position ?? 0) > server.log.length &&
      rules.has("an edit above the known head waits for `stored`")
    ) {
      return [];
    }

    return rules.has("a look-up counts only with what the server has stored since")
      ? [
          {
            name: `${name} ${verb} ${label}${from}`,
            next: handle(rules, state, name, server, message, result),
          },
        ]
      : [
          {
            name: `${name} looks for ${label}${from}`,
            next: changeServer(state, name, {
              looked: [...server.looked, { message, from: server.log.length, result }],
            }),
          },
        ];
  });
};

const looksBeside = (
  rules: Rules,
  state: State,
  name: ServerName,
  server: UpServer,
  message: Message,
): Steps => {
  const label = labelOf(message);
  const asked = server.looked.find((each) => isSame(each.message, message));
  const others = server.looked.filter((each) => each !== asked);

  const isAsking = asked !== undefined && !asked.result;
  const heard = isAsking ? hears(rules, state, name, server, asked, others) : [];
  const verdict = judge(rules, server, message, isAsking ? undefined : asked);

  if (verdict === "ask" && isAsking) {
    return heard;
  }

  if (verdict === "ask") {
    const question: Looked = { message, from: server.log.length, result: null };

    return [
      {
        name: `${name} asks the journal for ${label}`,
        next: changeServer(state, name, { looked: [...others, question] }),
      },
    ];
  }

  const isAhead =
    (verdict.position ?? 0) > server.log.length &&
    rules.has("an edit above the known head waits for `stored`");

  if (isAhead || (message.kind === "edit" && server.open)) {
    return heard;
  }

  return [
    ...heard,
    {
      name: `${name} ${message.kind === "edit" ? "decides" : "answers"} ${label}`,
      next: handle(rules, state, name, { ...server, looked: others }, message, verdict),
    },
  ];
};

const hears = (
  rules: Rules,
  state: State,
  name: ServerName,
  server: UpServer,
  { message, from }: Looked,
  others: ReadonlyArray<Looked>,
): Steps => {
  const copies: ReadonlyArray<readonly [from: string, copy: Copy]> = [
    ["", state.journal],
    ...(rules.canAskOldCopy && state.story.oldCopy
      ? [[" from an older copy", state.story.oldCopy] as const]
      : []),
  ];

  return copies.flatMap(([source, copy]) => {
    const isOther = copy.history !== server.history && rules.has("a look-up checks the history");
    const isBehind = copy.log.length < from && rules.has("a look-up checks the head");

    if (isOther || isBehind) {
      return [];
    }

    const result: LookUp = {
      position: findIn(copy, message.madeAt),
      start: copy.start,
      head: copy.log.length,
    };

    return [
      {
        name: `${name} hears of ${labelOf(message)}${source}`,
        next: changeServer(state, name, { looked: [...others, { message, from, result }] }),
      },
    ];
  });
};

const judge = (
  rules: Rules,
  server: UpServer,
  { madeAt }: Message,
  asked: Looked | undefined,
): LookUp | "ask" => {
  const { log, knowsAfter, history, open } = server;
  const own = log.findIndex((entry, at) => at >= knowsAfter && entry === `edit @${madeAt}`);
  const head = log.length;

  if (own !== -1 && rules.has("a look-up counts only with what the server has stored since")) {
    return { position: own + 1, start: 1, head };
  }

  const isInBatch = open?.tag === "batch" && open.request.madeAt.includes(madeAt);

  if (isInBatch && !rules.has("an edit counts as saved only after `stored`")) {
    return { position: head, start: 1, head };
  }

  const isAbove = history === 1 && madeAt > head;
  const isRemembered = earliestOf(rules, server, madeAt) > knowsAfter && !isAbove;
  const seen = asked?.result;

  if (
    !isRemembered &&
    !seen &&
    rules.has("a server asks for each edit that can be older than its memory")
  ) {
    return "ask";
  }

  if (
    !isRemembered &&
    asked &&
    asked.from < knowsAfter &&
    rules.has("a look-up from before the memory begins is asked again")
  ) {
    return "ask";
  }

  return { position: seen?.position ?? null, start: seen?.start ?? 1, head };
};

const isSame = (one: Message, other: Message): boolean =>
  JSON.stringify(one) === JSON.stringify(other);

const earliestOf = (rules: Rules, { backTo }: Pick<Copy, "backTo">, madeAt: number): number => {
  const all = rules.has("every restore counts") ? backTo : backTo.slice(-1);
  const counted = rules.has("the position of a restore counts") ? all : [];

  return Math.min(madeAt, ...counted) + 1;
};

const floorOf = ({ log }: UpServer): number =>
  Math.max(
    1,
    ...log
      .slice(log.lastIndexOf("forget") + 1)
      .flatMap((entry) => (entry.startsWith("other ") ? [Number(entry.slice(6))] : [])),
  );

export const isRefusedByCore = (rules: Rules, log: Log): boolean => {
  const exists = log.findLastIndex(isEdit) > log.lastIndexOf("delete");

  return !log.includes("card") || (rules.edit === "creates an object" && exists);
};

const handle = (
  rules: Rules,
  state: State,
  name: ServerName,
  server: UpServer,
  message: Message,
  { position, start, head }: LookUp,
): State => {
  const { number, madeAt, kind } = message;
  const next = withServer(take(state, message), name, server);

  const isUnsure =
    earliestOf(rules, rules.looksBeside ? server : state.journal, madeAt) < start &&
    rules.has("an edit that can be in the deleted part is not decided");

  const refuse = (): State => changeServer(next, name, { open: { tag: "refusal", message } });

  const isRefused = kind === "edit" && server.refused.includes(number);
  const isForgotten = kind === "edit" && number < floorOf(server);

  if (isRefused && !rules.has("the log goes before a remembered refusal")) {
    return refuse();
  }

  if (isForgotten && !rules.has("the log goes before the oldest open edit")) {
    return tell(rules, next, message, "not in the log", server.log.length);
  }

  if (isUnsure && !rules.has("an edit that is found was saved, also before the start")) {
    return tell(rules, next, message, "unknown");
  }

  if (position !== null) {
    return tell(rules, next, message, "saved");
  }

  if (isUnsure) {
    return tell(rules, next, message, "unknown");
  }

  if (kind === "question" || isForgotten) {
    return tell(rules, next, message, "not in the log", head);
  }

  if (isRefused) {
    return refuse();
  }

  const isFalse = server.history === 1 && madeAt > server.log.length;

  if (
    (isFalse && rules.has("an edit made above the head is refused")) ||
    isRefusedByCore(rules, server.log)
  ) {
    return refuse();
  }

  return sendBatch(next, name, server, [message], null);
};

const sendBatch = (
  state: State,
  name: ServerName,
  { history, fence, log }: UpServer,
  messages: ReadonlyArray<Message>,
  refused: Message | null,
): State => {
  const request: Request = {
    history,
    fence,
    head: log.length,
    madeAt: messages.map(({ madeAt }) => madeAt),
  };

  return changeServer(
    withJournal(state, { requests: [...state.journal.requests, request] }),
    name,
    { open: { tag: "batch", request, messages, refused } },
  );
};

const decidesTwo = (
  rules: Rules,
  state: State,
  name: ServerName,
  server: UpServer,
  first: Message,
): Steps => {
  const second = state.messages.find(
    (each) =>
      each !== first &&
      each.server === name &&
      each.kind === "edit" &&
      each.page !== first.page &&
      each.madeAt === first.madeAt,
  );

  const isAllowed =
    !rules.has("a group ends before the second copy of an edit") &&
    first.page === "page 1" &&
    !(server.isCareful && rules.has("after `known` a server decides one edit at a time"));

  if (
    !second ||
    !isAllowed ||
    findIn(state.journal, first.madeAt) !== null ||
    isRefusedByCore(rules, server.log)
  ) {
    return [];
  }

  const taken = take(take(state, first), second);
  const isTwice = rules.edit === "sets a field";

  return [
    {
      name: `${name} decides both copies of the edit in one group`,
      next: isTwice
        ? sendBatch(taken, name, server, [first, second], null)
        : sendBatch(taken, name, server, [first], second),
    },
  ];
};

/** An answer that nobody hears any more is lost. */
export const tell = (rules: Rules, state: State, message: Message, view: View, head = 0): State => {
  const page = listenerOf(state, message);

  const isOld =
    view !== "saved" &&
    page?.number !== message.number &&
    rules.has("an answer counts only for the newest number of the edit");

  if (!page || page.view === "saved" || isOld) {
    return state;
  }

  const { journal } = state;
  const place = journal.log.indexOf(`edit @${message.madeAt}`) + 1;
  const told = withPage(state, message.page, { ...page, view });

  if (view === "refused" && place > 0) {
    return slip(told, "a page hears `refused`, although the log has the edit");
  }

  const server = state.servers[message.server];
  const isPresent = server.phase === "serving" && server.history === journal.history;

  if (view === "saved" && place === 0 && isPresent) {
    return slip(told, "a page hears `saved`, but the canvas does not have the edit");
  }

  const isTooFar = isPresent && head > journal.log.length;
  const answeringLog = server.phase === "serving" && !isPresent ? server.log : journal.log;
  const through = answeringLog.indexOf(`edit @${message.madeAt}`) + 1;

  if (view === "not in the log" && (isTooFar || (through > 0 && through <= head))) {
    return slip(told, "a page hears that the edit is not in the log, but it is");
  }

  return view === "unknown" && findIn(journal, message.madeAt) !== null
    ? slip(told, "a page hears `unknown`, although the log has the edit")
    : told;
};

export const putBack = (state: State, messages: ReadonlyArray<Message>): State => {
  let next = state;

  for (const message of messages) {
    next = send(next, message);
  }

  return next;
};
