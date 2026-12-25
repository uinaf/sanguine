import { returnRemoval, spend, stepDown, tell, withSave, withServer, withStory } from "./change.ts";
import type { Steps } from "./change.ts";
import { serverNames } from "./state.ts";
import type { Person, Result, Rules, ServerName, State, UpServer } from "./state.ts";

export const peopleSteps = (rules: Rules, state: State): Steps =>
  serverNames.flatMap((name) => {
    const server = state.servers[name];

    return server.phase === "serving"
      ? [
          ...rules.saves.flatMap((person) => saveArrives(rules, state, person, name, server)),
          ...removalArrives(rules, state, name, server),
        ]
      : [];
  });

const saveArrives = (
  rules: Rules,
  state: State,
  person: Person,
  name: ServerName,
  server: UpServer,
): Steps => {
  const { result, history, hasOldPass } = state.saves[person];

  const isHere = server.waiting.includes(person) || server.open.page?.entry === person;

  if (isHere || (result !== "none" && result !== "open")) {
    return [];
  }

  if (result === "open" && hasOldPass && history === server.history) {
    return savesWithOldPass(rules, state, person, name, server);
  }

  if (result === "open") {
    return savesFrom(rules, state, person, name, server, history);
  }

  const { removal } = state.story;
  const isRemoved = person === "Ann" && removal.tag === "returned";

  return [
    ...Array.from({ length: state.journal.history }, (_, before) => before + 1).flatMap((started) =>
      savesFrom(rules, state, person, name, server, started),
    ),
    ...(isRemoved && removal.history < server.history
      ? savesWithOldPass(rules, state, person, name, server)
      : []),
  ];
};

const savesWithOldPass = (
  rules: Rules,
  state: State,
  person: Person,
  name: ServerName,
  server: UpServer,
): Steps => {
  const { history } = server;
  const step = `a new save of Ann with what she had before the restore reaches ${name}`;
  const next = withSave(state, person, { result: "open", history, hasOldPass: true });

  return rules.has("a pass or a run from before a restore does not count")
    ? answers(next, person, "not saved", step)
    : savesFrom(rules, next, person, name, server, history).map((each) => ({
        ...each,
        name: each.name.replace(`the save of ${person} reaches ${name}`, step),
      }));
};

const savesFrom = (
  rules: Rules,
  state: State,
  person: Person,
  name: ServerName,
  server: UpServer,
  started: number,
): Steps => {
  const isFirst = state.saves[person].result === "none" && started !== server.history;
  const other = started < server.history ? " from before the restore" : " from after the restore";
  const step = `the save of ${person}${isFirst ? other : ""} reaches ${name}`;

  const next = withSave(state, person, {
    ...state.saves[person],
    result: "open",
    history: started,
  });

  if (started > server.history) {
    return [{ name: step, next: stepDown(next, name) }];
  }

  const answer = answerAtOnce(rules, server, person, started);

  return answer === null
    ? [
        {
          name: step,
          next: withServer(next, name, {
            ...server,
            waiting: [...server.waiting, person].toSorted(),
          }),
        },
      ]
    : answers(next, person, answer, step);
};

const answerAtOnce = (
  rules: Rules,
  { known, history }: UpServer,
  person: Person,
  started: number,
): Result | null => {
  const isRemoved = person === "Ann" && known.canvas.includes("removal");
  const looks = isRemoved || rules.has("a server looks for a save before it decides");

  if (looks && known.page.includes(person)) {
    return "saved";
  }

  if (started !== history && rules.has("a save from before a restore is not decided again")) {
    return "unknown";
  }

  return isRemoved ? "not saved" : null;
};

/** The person hears the answer, or it is lost and the person asks again. */
export const answers = (state: State, person: Person, result: Result, step: string): Steps => [
  { name: `${step}. ${person} hears "${result}"`, next: tell(state, person, result) },
  ...(state.story.left.lostAnswer > 0 && state.saves[person].result === "open"
    ? [{ name: `${step}. The answer is lost`, next: spend(state, "lostAnswer") }]
    : []),
];

const removalArrives = (rules: Rules, state: State, name: ServerName, server: UpServer): Steps => {
  const { removal } = state.story;

  if (!rules.hasRemoval || removal.tag === "returned" || server.isDoorClosed) {
    return [];
  }

  const step = `the removal of Ann reaches ${name}`;

  if (server.known.canvas.includes("removal")) {
    return [{ name: `${step}. It is stored already`, next: returnRemoval(state, server) }];
  }

  const next = withServer(state, name, { ...server, isDoorClosed: true });

  return [
    { name: step, next: withStory(next, { removal: { tag: "asked", history: server.history } }) },
  ];
};
