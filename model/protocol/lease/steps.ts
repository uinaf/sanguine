import type { Step } from "../search.ts";
import {
  changeCard,
  letGo,
  setServer,
  stop,
  withAnn,
  withCard,
  withServer,
  withVic,
} from "./change.ts";
import { nothing, serverNames } from "./state.ts";
import type { Config, Guard, Server, ServerName, State } from "./state.ts";

type Steps = ReadonlyArray<Step<State>>;

type Has = (guard: Guard) => boolean;

const step = (name: string, next: State): Step<State> => ({ name, next });

const speaks = ({ claim }: Server, has: Has): boolean =>
  claim > 0 || !has("a server without a claim is quiet");

export const serverSteps = (config: Config, has: Has, state: State): Steps =>
  serverNames.flatMap((name) => {
    const server = state.servers[name];

    return [
      ...(server?.isOwner === true
        ? []
        : [step(`${name} claims`, claim(config, has, state, name))]),
      ...(server ? upSteps(config, has, state, name, server) : []),
    ];
  });

const claim = (config: Config, has: Has, state: State, name: ServerName): State => {
  const { storedHolds } = config.has;
  const isStored = storedHolds && state.card.isHoldStored;
  const old = stop(state, name);
  const taken = withCard(old, { isFree: false });
  const quiet = withServer(taken, name === "A" ? "B" : "A", { isOwner: false });
  const waits = has("agents wait after a takeover") && !storedHolds && !state.card.isFree;

  const next = setServer(quiet, name, {
    isOwner: true,
    claim: config.claim,
    missed: 0,
    wait: waits ? config.wait : 0,
    hold: isStored ? config.claim + config.margin : 0,
    isCurrentGrab: false,
    hasOpenEdit: false,
    hasNews: false,
    knowsRemoval: state.vic.removal !== "none",
  });

  const counted = isStored ? withAnn(next, { goneFor: 0 }) : next;

  if (!state.card.isSent) {
    return counted;
  }

  return has("the journal checks the fence")
    ? withCard(counted, { isSent: false, isUndo: false })
    : withCard(counted, { isSent: false, isSentLate: true });
};

const upSteps = (
  config: Config,
  has: Has,
  state: State,
  name: ServerName,
  server: Server,
): Steps => {
  const { ann, vic } = state;
  const { isOwner, hasOpenEdit, knowsRemoval } = server;
  const steps: Array<Step<State>> = [step(`${name} crashes`, stop(state, name))];

  if (!isOwner) {
    steps.push(step(`${name} learns that it lost its claim`, stop(state, name)));
  } else if (server.claim !== config.claim || server.missed > 0) {
    steps.push(
      step(`${name} renews its claim`, withServer(state, name, { claim: config.claim, missed: 0 })),
    );
  }

  if (config.has.stops && isOwner && !hasOpenEdit) {
    const isQuiet = server.hold === 0 || !has("a canvas with a hold is not given back as free");

    const isOver =
      server.wait === 0 || !has("a server that still waits gives nothing back as free");

    steps.push(
      step(
        `${name} stops and gives the canvas back`,
        withCard(stop(state, name), { isFree: isQuiet && isOver }),
      ),
    );
  }

  if (config.has.ann && ann.at === "offline") {
    steps.push(step(`Ann connects to ${name}`, withAnn(state, { at: name })));
  }

  if (hasOpenEdit && !(isOwner && state.card.isSent)) {
    steps.push(
      step(
        `${name} hears about its open edit`,
        isOwner ? withServer(state, name, answered(config)) : stop(state, name),
      ),
    );
  }

  if (config.has.vic && vic.at === "offline" && speaks(server, has) && !knowsRemoval) {
    steps.push(step(`Vic connects to ${name}`, withVic(state, { at: name })));
  }

  return [
    ...steps,
    ...agentSteps(config, has, state, name, server),
    ...newsSteps(has, state, name, server),
    ...removalSteps(config, has, state, name, server),
  ];
};

const answered = ({ has: { news } }: Config): Partial<Server> => ({
  hasOpenEdit: false,
  hasNews: news,
});

const newsSteps = (has: Has, state: State, name: ServerName, server: Server): Steps => {
  if (!server.hasNews || state.vic.at !== name || !speaks(server, has)) {
    return [];
  }

  const sent = withServer(state, name, { hasNews: false });
  const isQuiet = server.claim === 0;

  return [
    step(
      `${name} sends the agent's edit to Vic`,
      isQuiet
        ? withCard(sent, { broken: "a server without a claim sends an agent's edit to a person" })
        : sent,
    ),
  ];
};

const agentSteps = (
  config: Config,
  has: Has,
  state: State,
  name: ServerName,
  server: Server,
): Steps => {
  const { card, ann } = state;
  const { isOwner, hold, wait, hasOpenEdit } = server;
  const steps: Array<Step<State>> = [];

  if (config.has.storedHolds && card.isHoldStored && isOwner && hold === 0) {
    steps.push(step(`${name} clears the stored hold`, withCard(state, { isHoldStored: false })));
  }

  if (!(config.has.ann || config.has.news) || hasOpenEdit || wait > 0) {
    return steps;
  }

  const isWaiting = ann.question?.to === name && ann.question.isWaiting;

  if (isWaiting && has("a hold that waits goes before the next group")) {
    return steps;
  }

  const isUndo = config.has.undo;
  const isBetween = ann.edit?.to === name && ann.edit.isOvertaken;
  const early = isWaiting ? "an agent goes before a hold that waits" : card.broken;
  const broken = isBetween ? "an agent gets in between Ann's edit and her release" : early;
  const sent = withCard(withServer(state, name, { hasOpenEdit: true }), { broken });
  const isLate = !isOwner && !has("the journal checks the fence");

  const next =
    isOwner || isLate
      ? withCard(sent, isOwner ? { isSent: true, isUndo } : { isSentLate: true, isUndo })
      : sent;

  if (!isUndo) {
    return hold === 0 || !has("an agent's edit looks for holds")
      ? [...steps, step(`${name} sends an agent's edit`, next)]
      : steps;
  }

  if (card.isUndone || card.isUndo) {
    return steps;
  }

  const isSkipped = hold > 0 && has("an undo looks for holds");
  const skipped = isOwner ? withCard(state, { isUndone: true }) : stop(state, name);

  return [...steps, step(`${name} decides the undo`, isSkipped ? skipped : next)];
};

const removalSteps = (
  config: Config,
  has: Has,
  state: State,
  name: ServerName,
  server: Server,
): Steps => {
  const { vic } = state;
  const { isOwner, wait, knowsRemoval } = server;

  if (config.has.vic && vic.removal === "none" && isOwner) {
    const settles = config.has.relay && has("a removal waits for relays");

    return [
      step(
        `${name} stores the removal`,
        withVic(withServer(state, name, { knowsRemoval: true }), {
          at: vic.at === name ? "offline" : vic.at,
          removal: "stored",
          wait: settles ? config.claim : 0,
        }),
      ),
    ];
  }

  const mayReturn = wait === 0 || !has("a removal waits after a takeover");

  if (vic.removal === "stored" && isOwner && knowsRemoval && mayReturn && vic.wait === 0) {
    return [step(`${name} says that the removal is done`, withVic(state, { removal: "returned" }))];
  }

  const isSending = vic.at === name && speaks(server, has) && !knowsRemoval;

  return vic.removal === "returned" && isSending ? [sendsToVic(state, name)] : [];
};

const sendsToVic = (state: State, from: string): Step<State> =>
  step(
    `${from} sends to Vic`,
    withCard(state, { broken: "a removed person gets something after the removal returned" }),
  );

export const annSteps = (config: Config, has: Has, state: State): Steps => {
  const { ann } = state;
  const steps: Array<Step<State>> = [];
  const { question, grant, belief, releaseTo } = ann;

  if (config.has.ann && ann.at !== "gone") {
    steps.push(step("Ann's device dies", withAnn(state, { ...letGo(ann), at: "gone" })));
  }

  if (ann.at === "A" || ann.at === "B") {
    steps.push(step("Ann loses the connection", withAnn(state, { at: "offline" })));

    const next = withServer(state, "A", { isCurrentGrab: false });
    const ofNoGrab = withServer(next, "B", { isCurrentGrab: false });

    if (!ann.isDragging) {
      steps.push(step("Ann grabs the card", withAnn(ofNoGrab, { isDragging: true })));
    } else if (!question && !grant) {
      const asked = { to: ann.at, age: 0, isOld: false, isWaiting: false };
      steps.push(step("Ann asks for a hold", withAnn(state, { question: asked })));
    }

    if (ann.isDragging && releaseTo === null) {
      steps.push(
        step(
          "Ann lets the card go",
          withAnn(ofNoGrab, {
            ...letGo(ann),
            releaseTo: ann.at,
            edit: ann.edit ?? (config.has.drop ? { to: ann.at, isOvertaken: false } : null),
          }),
        ),
      );
    }
  }

  if (grant && ann.isDragging) {
    steps.push(
      step(
        "Ann hears that the hold is granted",
        withAnn(state, { grant: null, belief: grant.left >= belief.left ? grant : belief }),
      ),
    );
  }

  const { edit } = ann;
  const decider = edit && state.servers[edit.to];

  if (edit && decider?.isOwner === true && !decider.hasOpenEdit) {
    steps.push(step(`${edit.to} decides Ann's edit`, withAnn(state, { edit: null })));
  }

  const isBehind = edit !== null && edit.to === releaseTo;

  if (releaseTo !== null && !(isBehind && has("a release waits for the edits before it"))) {
    const isOld = state.servers[releaseTo]?.isCurrentGrab === true;
    const ends = isBehind && (state.servers[releaseTo]?.hold ?? 0) > 0;

    const heard = withAnn(state, {
      releaseTo: null,
      edit: ends ? { ...edit, isOvertaken: true } : edit,
    });

    steps.push(
      step(
        `${releaseTo} hears that Ann let go`,
        isOld && has("releases are numbered")
          ? heard
          : withServer(heard, releaseTo, { hold: 0, isCurrentGrab: false }),
      ),
    );
  }

  return [...steps, ...grants(config, has, state)];
};

const grants = (config: Config, has: Has, state: State): Steps => {
  const { ann, card } = state;
  const { question } = ann;
  const server = question && state.servers[question.to];

  if (!server) {
    return [];
  }

  const { storedHolds } = config.has;
  const { to, age } = question;
  const name = `${to} answers Ann's question`;
  const waits = has("no new hold while an agent's edit is open") && !storedHolds;

  if (config.has.queue && server.hasOpenEdit && waits && !question.isWaiting) {
    const next = withAnn(state, { question: { ...question, isWaiting: true } });

    return [step(`${to} hears Ann's question, and it waits`, next)];
  }

  if (!speaks(server, has) || (server.hasOpenEdit && waits)) {
    return [];
  }

  if (card.isDeleted) {
    return [step(name, withAnn(state, { question: null }))];
  }

  const isOther = !server.isCurrentGrab && has("a stored hold belongs to one grab");

  if (storedHolds && !server.isOwner && (!card.isHoldStored || server.hold === 0 || isOther)) {
    return [step(name, stop(state, to))];
  }

  const granted = has("a hold ends before the claim")
    ? Math.min(config.hold, server.claim)
    : config.hold;

  if (granted === 0) {
    return [];
  }

  const isCurrent = ann.isDragging && !(question.isOld && has("releases are numbered"));
  const left = has("a client counts a hold from its question") ? granted - age : granted;

  const held = withServer(state, to, {
    hold: granted + config.margin,
    isCurrentGrab: isCurrent,
  });

  return [
    step(
      name,
      withAnn(storedHolds ? withCard(held, { isHoldStored: true }) : held, {
        question: null,
        grant: isCurrent && left > 0 && ann.at !== "gone" ? { ...nothing, left } : null,
      }),
    ),
  ];
};

export const cardSteps = (config: Config, has: Has, state: State): Steps => {
  const { card, servers } = state;
  const steps: Array<Step<State>> = [];

  if (card.isSent) {
    const isRefused =
      config.has.storedHolds && card.isHoldStored && has("the journal looks for stored holds");

    const next = isRefused
      ? withCard(state, { isSent: false, isUndo: false })
      : changeCard(state, { isSent: false });

    const owner = serverNames.find((name) => servers[name]?.isOwner === true);

    steps.push(
      step(
        "the journal gets the open edit",
        owner
          ? withServer(next, owner, { ...answered(config), claim: config.claim, missed: 0 })
          : next,
      ),
      step("the journal gets the open edit, but the answer is lost", next),
    );
  }

  if (card.isSentLate) {
    steps.push(step("the journal gets a late edit", changeCard(state, { isSentLate: false })));
  }

  return steps;
};

export const relaySteps = (config: Config, has: Has, state: State): Steps => {
  const { vic } = state;
  const { relay } = vic;

  if (!config.has.relay) {
    return [];
  }

  const steps: Array<Step<State>> = [];
  const mayRead = relay.left > 0 || !has("a server without a claim is quiet");
  const isRemoved = vic.removal !== "none";

  if (config.has.vic && vic.at === "offline" && !relay.knowsRemoval && mayRead) {
    steps.push(step("Vic connects to the relay", withVic(state, { at: "relay" })));
  }

  if (relay.left !== config.claim || relay.knowsRemoval !== isRemoved) {
    const knowsRemoval = has("a relay obeys a removal") ? isRemoved : relay.knowsRemoval;

    steps.push(
      step(
        "the relay reads the log",
        withVic(state, {
          relay: { left: config.claim, knowsRemoval },
          at: knowsRemoval && vic.at === "relay" ? "offline" : vic.at,
        }),
      ),
    );
  }

  if (vic.at === "relay" && !relay.knowsRemoval && mayRead && vic.removal === "returned") {
    steps.push(sendsToVic(state, "the relay"));
  }

  return steps;
};
