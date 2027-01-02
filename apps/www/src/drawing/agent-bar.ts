import type { Mark } from "@sanguine.build/client/editor";
import type { OpenDrawing } from "@sanguine.build/client/drawing";

import { agentIn, guestIn, isAgentOf } from "./agents.ts";
import { button, element, label, paper } from "./controls.ts";
import { pausedMs } from "./limits.ts";
import { type Box, follower, type Look } from "./follow.ts";

const post = (path: string, body: string, signal?: AbortSignal): Promise<Response> =>
  fetch(path, {
    ...{ method: "POST", body, redirect: "error", cache: "no-store" },
    ...(signal && { signal }),
  });

const renewMs = pausedMs / 3;

const change = (writer: string, what: "stop" | "pause" | "resume"): Promise<boolean> =>
  post(`/agents/${what}`, writer, what === "stop" ? undefined : AbortSignal.timeout(renewMs)).then(
    ({ ok }) => ok,
    () => false,
  );

const inkedBy = (marks: ReadonlyArray<Mark>, writer: string): ReadonlyArray<Mark> =>
  marks.filter((mark) => mark.writer === writer && mark.ink !== "");

function say(problem: string): void {
  label("agent-problem").textContent = problem;
}

async function tell(writer: string, what: "stop" | "pause" | "resume"): Promise<boolean> {
  say("");

  const ok = await change(writer, what);

  if (!ok) {
    say(`Couldn’t ${what} the agent. Try again.`);
  }

  return ok;
}

function freeWindow(): Box {
  const tools = label("tools").getBoundingClientRect();
  const left = tools.height > tools.width ? tools.right : 0;
  const top = element("header").getBoundingClientRect().bottom;
  const bottom = label("begin").getBoundingClientRect().top;

  return {
    ...{ x: left, y: top },
    width: Math.max(1, paper.clientWidth - left),
    height: Math.max(1, bottom - top),
  };
}

export function freeView(): Box {
  const { x, y, width } = paper.viewBox.baseVal;
  const scale = width / paper.clientWidth;
  const free = freeWindow();

  return {
    ...{ x: x + free.x * scale, y: y + free.y * scale },
    ...{ width: free.width * scale, height: free.height * scale },
  };
}

async function* linesOf(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = "";

  for (let read = await reader.read(); !read.done; read = await reader.read()) {
    const lines = (rest + decoder.decode(read.value, { stream: true })).split("\n");

    rest = lines.pop() ?? "";
    yield* lines;
  }
}

const count = (size: number, one: string, more: string): string =>
  size === 0 ? "" : `${size} ${size === 1 ? one : more}`;

const refusals: ReadonlyMap<number, string> = new Map([
  [409, "Four agents are drawing. Wait until one leaves."],
  [429, "Many agents came just now. Try again in a minute."],
]);

function tellWho(
  drawing: ReadonlyArray<string>,
  paused: ReadonlyArray<string>,
  you: string | null,
): string {
  const name = (writer: string) => agentIn(writer, you);
  const [first, second] = drawing.map(name);

  if (first === undefined) {
    const [still] = paused.map(name);

    if (still === undefined) {
      return "Draw with friends and agents in real time.";
    }

    return paused.length === 1 ? `${still} is paused.` : `${paused.length} agents are paused.`;
  }

  if (drawing.length > 2) {
    return `${drawing.length} agents are drawing.`;
  }

  return second === undefined ? `${first} is drawing.` : `${first} and ${second} are drawing.`;
}

function tellEnd(writer: string, why: string): void {
  const name = agentIn(writer) ?? "The agent";

  if (why === "failed") {
    say(`${name} had to leave: the model did not answer.`);
  } else if (why === "unsaved") {
    say(`${name} had to leave: its stroke was not saved.`);
  }
}

/**
 * "Add agent", and a list of who is here: each person with an open page, and the agents that draw or whose
 * strokes are still on the drawing. Stop an agent, or take away all it drew. The button counts only who is
 * here now.
 */
export function agentBar(
  room: Pick<OpenDrawing, "marks" | "peers" | "here" | "state" | "saveAll">,
  look: Look,
) {
  const view = follower(look, freeWindow);
  const add = button("add-agent");
  const pause = button("pause-agent");
  const own = new Map<string, number>();
  let renewing = Promise.resolve();
  const open = button("drawers");
  const list = label("agents");
  const happening = label("happening");
  const rows = new Map<string, ReturnType<typeof makeRow>>();
  const undone = new Set<string>();
  const erasing = new Set<string>();
  let adding = 0;
  let saving = 0;
  let marks: ReadonlyArray<Mark> | undefined;
  let drew: ReadonlyArray<string> = [];
  let known: ReadonlyArray<string> | undefined;
  let people: ReadonlyArray<HTMLElement> = [];

  function erase(writer: string): void {
    const gone = inkedBy(room.marks(), writer).filter(({ id }) => !erasing.has(id));

    if (gone.length === 0) {
      return;
    }

    for (const { id } of gone) {
      erasing.add(id);
    }

    saving += 1;
    room
      .saveAll(gone.map(({ id }) => ({ id, ink: "" })))
      .catch(() => {
        for (const { id } of gone) {
          erasing.delete(id);
        }

        undone.delete(writer);
        say("Couldn’t undo everything. Try again.");
      })
      .finally(() => {
        saving -= 1;
        render();
      });
  }

  function makeRow(writer: string, name: string) {
    const row = document.createElement("li");
    const title = document.createElement("span");
    const halt = document.createElement("button");
    const undo = document.createElement("button");

    halt.textContent = "Stop";
    halt.ariaLabel = `Stop ${name}`;
    undo.textContent = "Undo";
    undo.ariaLabel = `Undo everything ${name} drew`;
    halt.onclick = () => void tell(writer, "stop");
    undo.onclick = () => {
      undone.add(writer);
      void tell(writer, "stop");
      erase(writer);
      render();
    };

    row.dataset["agent"] = writer;
    row.append(title, halt, undo);

    return { row, halt, title };
  }

  function renderPeople(): void {
    if (known === room.here()) {
      return;
    }

    known = room.here();

    const { you } = room.state();

    people = known
      .filter((writer) => agentIn(writer) === undefined)
      .sort((one, other) => Number(other === you) - Number(one === you))
      .map((writer) => {
        const row = document.createElement("li");
        const title = document.createElement("span");

        title.textContent = writer === you ? "You" : guestIn(writer);
        row.dataset["person"] = writer;
        row.append(title);

        return row;
      });
  }

  function renderOrder(here: ReadonlyMap<string, boolean>): void {
    const drawing: Array<HTMLElement> = [];
    const finished: Array<HTMLElement> = [];

    for (const [writer, { row }] of [...rows].toReversed()) {
      (here.has(writer) ? drawing : finished).push(row);
    }

    const all = [...drawing, ...people, ...finished];

    if (all.length !== list.children.length || all.some((row, at) => row !== list.children[at])) {
      list.replaceChildren(...all);
    }
  }

  const ownHere = () =>
    room.peers().filter(({ writer }) => own.has(writer) || isAgentOf(writer, room.state().you));

  function renderPause(): void {
    const here = ownHere();
    const [first, ...others] = here;

    pause.hidden = first === undefined;

    if (first !== undefined) {
      const does = here.some(({ isPaused }) => !isPaused) ? "pause" : "resume";
      const one = isAgentOf(first.writer, room.state().you) ? "my agent" : agentIn(first.writer);
      const whom = others.length === 0 ? one : "my agents";
      const says = `${does === "pause" ? "Pause" : "Resume"} ${whom}`;

      if (pause.textContent !== says) {
        pause.textContent = says;
        pause.dataset["does"] = does;
      }
    }
  }

  async function holdStill(writer: string, ask: () => Promise<boolean>): Promise<void> {
    if (await ask()) {
      own.set(writer, Date.now() + pausedMs);
    }
  }

  async function pauseOrResume(): Promise<void> {
    const here = ownHere();
    const isPausing = here.some(({ isPaused }) => !isPaused);

    pause.disabled = true;
    await renewing;
    await Promise.all(
      here.map(async ({ writer, isPaused }) => {
        if (!isPausing) {
          own.set(writer, 0);
          await tell(writer, "resume");
        } else if (!isPaused) {
          await holdStill(writer, () => tell(writer, "pause"));
        }
      }),
    );
    pause.disabled = false;
  }

  async function renew(): Promise<void> {
    const paused = [...own].filter(([, until]) => until > Date.now());

    await Promise.all(paused.map(([writer]) => holdStill(writer, () => change(writer, "pause"))));
  }

  setInterval(() => {
    if (!pause.disabled) {
      renewing = renew();
    }
  }, renewMs);

  function render(): void {
    renderPeople();
    renderPause();

    for (const writer of undone) {
      erase(writer);
    }

    const here = new Map(room.peers().map(({ writer, isPaused }) => [writer, isPaused]));

    if (marks !== room.marks()) {
      marks = room.marks();
      drew = marks.flatMap(({ writer, ink }) => (ink === "" ? [] : [writer]));
    }

    const shown = new Map<string, string>();

    for (const writer of new Set([...drew, ...here.keys()])) {
      const name = agentIn(writer, room.state().you);

      if (name !== undefined && !undone.has(writer)) {
        shown.set(writer, name);
      }
    }

    for (const [writer, name] of shown) {
      if (!rows.has(writer)) {
        rows.set(writer, makeRow(writer, name));
      }
    }

    for (const [writer, { halt, title }] of rows) {
      const now = here.get(writer) === true ? "Paused" : "Drawing";
      const doing = here.has(writer) ? now : "Finished";
      const state = `${agentIn(writer, room.state().you)} · ${doing}`;

      halt.hidden = !here.has(writer);

      if (title.textContent !== state) {
        title.textContent = state;
      }

      if (!shown.has(writer)) {
        rows.delete(writer);
      }
    }

    renderOrder(here);

    const drawing = [...rows.keys()].filter((writer) => here.has(writer));

    const who = [
      count(people.length, "person", "people"),
      count(drawing.length, "agent", "agents"),
    ].filter((part) => part !== "");

    const isAlone = rows.size === 0 && people.length < 2;

    open.hidden = isAlone;

    const says = who.join(" · ") || "Agents";

    if (open.textContent !== says) {
      open.textContent = says;
    }

    const isWatching = room.state().why === "view_only";

    const happens = isWatching
      ? "The canvas is full. You can draw when somebody leaves."
      : tellWho(
          drawing.filter((writer) => here.get(writer) === false),
          drawing.filter((writer) => here.get(writer) === true),
          room.state().you,
        );

    if (happening.textContent !== happens) {
      happening.textContent = happens;
    }

    if (isAlone && saving === 0) {
      list.hidePopover();
    }
  }

  async function accompany(body: ReadableStream<Uint8Array>): Promise<void> {
    const agent = crypto.randomUUID();
    let writer = "";

    try {
      for await (const line of linesOf(body)) {
        const [kind, ...words] = line.split(" ");

        if (kind === "place") {
          const [x = 0, y = 0, width = 0, height = 0] = words.map(Number);

          view.place(agent, { x, y, width, height });
        } else if (kind === "name") {
          writer = words[0] ?? "";
          own.set(writer, 0);
          render();
        } else if (kind === "over") {
          tellEnd(writer, words[0] ?? "");
        }
      }
    } finally {
      view.forget(agent);
    }
  }

  async function addOne(): Promise<void> {
    adding += 1;
    view.start();
    add.ariaBusy = "true";
    say("");

    try {
      const answer = await post("/agents/add", JSON.stringify(freeView()));

      if (answer.ok && answer.body !== null) {
        accompany(answer.body).catch(() => {});
      } else {
        say(refusals.get(answer.status) ?? "No agent could come. Try again.");
      }
    } catch {
      say("No agent could come. Try again.");
    } finally {
      adding -= 1;
      add.ariaBusy = String(adding > 0);
    }
  }

  add.onclick = () => void addOne();
  pause.onclick = () => void pauseOrResume();

  return { render, view };
}
