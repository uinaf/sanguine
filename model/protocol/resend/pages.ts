import { changeServer, send, spend, withPage } from "./change.ts";
import type { Steps } from "./change.ts";
import { isEdit, pageNames, serverNames } from "./state.ts";
import type { Message, Page, PageName, Rules, State } from "./state.ts";

export const pageSteps = (rules: Rules, state: State): Steps =>
  pageNames.flatMap((name) => {
    const page = state.pages[name];

    if (!page) {
      return [];
    }

    return page.at === null
      ? [...connects(rules, state, name, page), ...copiesDevice(state, name, page)]
      : [
          ...hearsEntry(rules, state, name, page),
          ...sendsAgain(rules, state, name, page),
          ...leaves(state, name, page),
          ...copiesDevice(state, name, page),
        ];
  });

const messageOf = (name: PageName, page: Page, kind: Message["kind"]): Message => ({
  page: name,
  connection: page.connection,
  server: page.at ?? "A",
  number: page.number,
  kind,
  madeAt: page.madeAt,
});

const triedAgain = (rules: Rules, page: Page): Page =>
  rules.has("an edit keeps its id on every try") ? page : { ...page, madeAt: page.loadedAt };

export const sendEdit = (state: State, name: PageName, page: Page): State =>
  send(withPage(state, name, page), messageOf(name, page, "edit"));

export const ask = (state: State, name: PageName, page: Page): State =>
  send(withPage(state, name, page), messageOf(name, page, "question"));

const connects = (rules: Rules, state: State, name: PageName, page: Page): Steps =>
  serverNames.flatMap((at) => {
    const server = state.servers[at];

    if (server.phase === "down") {
      return [];
    }

    const connected: Page = {
      ...page,
      at,
      connection: page.connection + 1,
      loadedAt: server.log.length,
    };

    const met = changeServer(state, at, {
      connections: { ...server.connections, [name]: connected.connection },
    });

    const step = `${name} connects to ${at}`;

    if (
      page.view === "open" ||
      (page.view === "checking" &&
        !rules.has("an updated page only asks about an incompatible edit"))
    ) {
      const tried = page.connection === 0 ? connected : triedAgain(rules, connected);

      return [{ name: `${step} and sends its edit`, next: sendEdit(met, name, tried) }];
    }

    const asks =
      (page.view === "checking" || page.view === "refused" || page.view === "not in the log") &&
      rules.has("a page asks again after each new connection");

    return asks
      ? [{ name: `${step} and asks for its edit`, next: ask(met, name, connected) }]
      : [{ name: step, next: withPage(met, name, connected) }];
  });

const hearsEntry = (rules: Rules, state: State, name: PageName, page: Page): Steps => {
  const server = page.at && state.servers[page.at];

  if (!server || server.phase === "down" || page.view === "saved") {
    return [];
  }

  if (page.view !== "open" && !rules.has("an entry outranks an earlier answer")) {
    return [];
  }

  return server.log.slice(page.loadedAt).includes(`edit @${page.madeAt}`)
    ? [
        {
          name: `${name} reads the entry of its edit`,
          next: withPage(state, name, { ...page, view: "saved" }),
        },
      ]
    : [];
};

const sendsAgain = (rules: Rules, state: State, name: PageName, page: Page): Steps =>
  !(
    rules.updated &&
    name === "page 1" &&
    rules.has("an updated page only asks about an incompatible edit")
  ) &&
  state.story.left.sendAgain > 0 &&
  (page.view === "refused" || page.view === "not in the log")
    ? [
        {
          name: `the person at ${name} sends the edit again`,
          next: sendEdit(spend(state, "sendAgain"), name, {
            ...triedAgain(rules, page),
            view: "open",
            number: page.nextNumber,
            nextNumber: page.nextNumber + 1,
          }),
        },
      ]
    : [];

const leaves = (state: State, name: PageName, page: Page): Steps =>
  state.story.left.drop > 0
    ? [
        {
          name: `${name} loses its connection`,
          next: withPage(spend(state, "drop"), name, { ...page, at: null }),
        },
      ]
    : [];

const copiesDevice = (state: State, name: PageName, page: Page): Steps =>
  name === "page 1" && state.story.left.copyDevice > 0 && page.view !== "saved"
    ? [
        {
          name: "the device is copied",
          next: withPage(spend(state, "copyDevice"), "page 2", { ...page, at: null }),
        },
      ]
    : [];

/** Another edit of page 1, which has no open edit now. It goes through the owner at once. */
export const otherEditOf = (state: State): { state: State; floor: number } | null => {
  const page = state.pages["page 1"];

  if (!page || state.story.left.otherEdit === 0 || page.view === "open") {
    return null;
  }

  return {
    state: withPage(spend(state, "otherEdit"), "page 1", {
      ...page,
      nextNumber: page.nextNumber + 1,
    }),
    floor: page.nextNumber,
  };
};

export const editsIn = (state: State): number => state.journal.log.filter(isEdit).length;
