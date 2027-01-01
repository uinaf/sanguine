import type { Mark } from "@sanguine.build/client/editor";
import type { OpenDrawing } from "@sanguine.build/client/drawing";

import { agentIn } from "./agents.ts";
import { button, element, label, paper } from "./controls.ts";
import { type Box, follower, type Look } from "./follow.ts";

const post = (path: string, body: string): Promise<Response> =>
  fetch(path, { method: "POST", body, redirect: "error", cache: "no-store" });

const inkedBy = (marks: ReadonlyArray<Mark>, writer: string): ReadonlyArray<Mark> =>
  marks.filter((mark) => mark.writer === writer && mark.ink !== "");

function say(problem: string): void {
  label("agent-problem").textContent = problem;
}

async function stop(writer: string): Promise<void> {
  say("");

  try {
    const { ok } = await post("/agents/stop", writer);

    if (!ok) {
      say("Couldn’t stop the agent. Try again.");
    }
  } catch {
    say("Couldn’t stop the agent. Try again.");
  }
}

function freeWindow(): Box {
  const tools = label("tools").getBoundingClientRect();
  const isBeside = tools.height > tools.width;
  const left = isBeside ? tools.right : 0;
  const top = element("header").getBoundingClientRect().bottom;
  const code = element(".sdk").getBoundingClientRect();
  const beside = code.height > 0 ? code.top : paper.clientHeight;
  const bottom = isBeside ? beside : tools.top;

  return {
    ...{ x: left, y: top },
    width: Math.max(1, paper.clientWidth - left),
    height: Math.max(1, bottom - top),
  };
}

function freeView(): Box {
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

function tellEnd(writer: string, why: string): void {
  const name = agentIn(writer) ?? "The agent";

  if (why === "failed") {
    say(`${name} had to leave: the model did not answer.`);
  } else if (why === "unsaved") {
    say(`${name} had to leave: its stroke was not saved.`);
  }
}

/**
 * "Add agent", and a list of the agents that are here or whose strokes are still on the drawing: stop one,
 * or take away all it drew.
 */
export function agentBar(room: Pick<OpenDrawing, "marks" | "peers" | "saveAll">, look: Look) {
  const view = follower(look, freeWindow);
  const add = button("add-agent");
  const open = button("drawers");
  const list = label("agents");
  const rows = new Map<string, ReturnType<typeof makeRow>>();
  const undone = new Set<string>();
  const erasing = new Set<string>();
  let adding = 0;
  let saving = 0;
  let marks: ReadonlyArray<Mark> | undefined;
  let drew: ReadonlyArray<string> = [];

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

    title.textContent = name;
    halt.textContent = "Stop";
    halt.ariaLabel = `Stop ${name}`;
    undo.textContent = "Undo";
    undo.ariaLabel = `Undo everything ${name} drew`;
    halt.onclick = () => void stop(writer);
    undo.onclick = () => {
      undone.add(writer);
      void stop(writer);
      erase(writer);
      render();
    };

    row.dataset["agent"] = writer;
    row.append(title, halt, undo);
    list.prepend(row);

    return { row, halt };
  }

  function render(): void {
    for (const writer of undone) {
      erase(writer);
    }

    const here = new Set(room.peers().map(({ writer }) => writer));

    if (marks !== room.marks()) {
      marks = room.marks();
      drew = marks.flatMap(({ writer, ink }) => (ink === "" ? [] : [writer]));
    }

    const shown = new Map<string, string>();

    for (const writer of new Set([...drew, ...here])) {
      const name = agentIn(writer);

      if (name !== undefined && !undone.has(writer)) {
        shown.set(writer, name);
      }
    }

    for (const [writer, name] of shown) {
      if (!rows.has(writer)) {
        rows.set(writer, makeRow(writer, name));
      }
    }

    for (const [writer, { row, halt }] of rows) {
      halt.hidden = !here.has(writer);

      if (!shown.has(writer)) {
        row.remove();
        rows.delete(writer);
      }
    }

    const agents = rows.size === 1 ? "1 agent" : `${rows.size} agents`;

    if (open.ariaLabel !== agents) {
      open.ariaLabel = agents;
      label("drawers-count").textContent = String(rows.size);
      open.hidden = rows.size === 0;
    }

    open.classList.toggle(
      "busy",
      [...rows.keys()].some((writer) => here.has(writer)),
    );

    if (rows.size === 0 && saving === 0) {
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
        say(
          answer.status === 409
            ? "Four agents are drawing. Wait until one leaves."
            : "No agent could come. Try again.",
        );
      }
    } catch {
      say("No agent could come. Try again.");
    } finally {
      adding -= 1;
      add.ariaBusy = String(adding > 0);
    }
  }

  add.onclick = () => void addOne();

  return { render };
}
