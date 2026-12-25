import type { Step } from "../search.ts";
import { nameOf, waiterOf } from "./state.ts";
import type {
  Batch,
  Fault,
  Journal,
  Person,
  Request,
  Result,
  Rules,
  Save,
  Server,
  ServerName,
  Slip,
  State,
  UpServer,
} from "./state.ts";

export type Steps = ReadonlyArray<Step<State>>;

export const withServer = (state: State, name: ServerName, server: Server): State => ({
  ...state,
  servers: name === "A" ? { A: server, B: state.servers.B } : { A: state.servers.A, B: server },
});

export const withJournal = (state: State, change: Partial<Journal>): State => ({
  ...state,
  journal: { ...state.journal, ...change },
});

export const withSave = (state: State, person: Person, save: Save): State => ({
  ...state,
  saves: person === "Ann" ? { Ann: save, Bo: state.saves.Bo } : { Ann: state.saves.Ann, Bo: save },
});

export const withStory = (state: State, change: Partial<State["story"]>): State => ({
  ...state,
  story: { ...state.story, ...change },
});

export const spend = (state: State, fault: Fault): State => {
  const { left } = state.story;

  return withStory(state, { left: { ...left, [fault]: left[fault] - 1 } });
};

export const slip = (state: State, name: Slip): State =>
  state.story.slips.includes(name)
    ? state
    : withStory(state, { slips: [...state.story.slips, name].toSorted() });

/** The first answer that arrives ends the save. */
export const tell = (state: State, person: Person, result: Result): State => {
  const save = state.saves[person];

  return save.result === "open" ? withSave(state, person, { ...save, result }) : state;
};

/** The server is gone, or knows that it lost the canvas. Everything that waits there is lost. */
export const stepDown = (state: State, name: ServerName, kept: Batch | null = null): State =>
  withServer(state, name, { phase: "down", kept });

export const returnRemoval = (state: State, { history }: UpServer): State =>
  withStory(state, { removal: { tag: "returned", history } });

export const send = (state: State, batch: Batch): State => {
  const { requests } = state.journal;
  const same = requests.find((each) => !each.isChecked && nameOf(each) === nameOf(batch));

  const next: ReadonlyArray<Request> = same
    ? requests.map((each) => (each === same ? { ...each, copies: each.copies + 1 } : each))
    : [...requests, { ...batch, isChecked: false, copies: 1 }];

  return withRequests(state, next);
};

/** Takes one copy of a request off its way. */
export const take = (state: State, request: Request): State =>
  withRequests(
    state,
    state.journal.requests.flatMap((each) => {
      if (each !== request) {
        return [each];
      }

      return each.copies > 1 ? [{ ...each, copies: each.copies - 1 }] : [];
    }),
  );

const withRequests = (state: State, requests: ReadonlyArray<Request>): State =>
  withJournal(state, {
    requests: requests.toSorted((one, other) => (textOf(one) < textOf(other) ? -1 : 1)),
  });

const textOf = (request: Request): string => `${nameOf(request)} ${request.isChecked}`;

/** Drops late requests that the journal can only turn down, when nobody waits for the answer. */
export const forget = (state: State, rules: Rules): State => {
  const { history, fence, requests } = state.journal;

  const isLost = (request: Request): boolean =>
    !request.isChecked &&
    waiterOf(state, request) === null &&
    rules.has("every log checks the history of the canvas") &&
    (request.history !== history ||
      (rules.has("every log checks the fence of the canvas") && request.fence !== fence));

  return requests.some(isLost)
    ? withJournal(state, { requests: requests.filter((request) => !isLost(request)) })
    : state;
};
