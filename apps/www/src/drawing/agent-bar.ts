import type { Mark } from "@sanguine.build/client/editor";
import type { OpenDrawing } from "@sanguine.build/client/drawing";

import { agentIn } from "./agents.ts";
import { button, element, label, paper } from "./controls.ts";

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

function freeView() {
  const { x, y, width } = paper.viewBox.baseVal;
  const scale = width / paper.clientWidth;
  const tools = label("tools").getBoundingClientRect();
  const isBeside = tools.height > tools.width;
  const left = isBeside ? tools.right : 0;
  const top = element("header").getBoundingClientRect().bottom;
  const bottom = isBeside ? element(".sdk").getBoundingClientRect().top : tools.top;

  return {
    ...{ x: x + left * scale, y: y + top * scale },
    width: Math.max(1, (paper.clientWidth - left) * scale),
    height: Math.max(1, (bottom - top) * scale),
  };
}

function tellEnd(answer: string): void {
  const [writer = "", why] = answer.split("\n");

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
export function agentBar(room: Pick<OpenDrawing, "marks" | "peers" | "saveAll">) {
  const add = button("add-agent");
  const open = button("drawers");
  const list = label("agents");
  const rows = new Map<string, ReturnType<typeof makeRow>>();
  const undone = new Set<string>();
  const erasing = new Set<string>();
  let adding = 0;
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

    room.saveAll(gone.map(({ id }) => ({ id, ink: "" }))).catch(() => {
      for (const { id } of gone) {
        erasing.delete(id);
      }

      undone.delete(writer);
      say("Couldn’t undo everything. Try again.");
      render();
      list.showPopover();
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

    if (rows.size === 0 && list.matches(":popover-open")) {
      list.hidePopover();
    }

    open.classList.toggle(
      "busy",
      [...rows.keys()].some((writer) => here.has(writer)),
    );
  }

  async function addOne(): Promise<void> {
    adding += 1;
    add.ariaBusy = "true";
    say("");

    try {
      const answer = await post("/agents/add", JSON.stringify(freeView()));

      if (answer.ok) {
        void answer.text().then(tellEnd, () => {});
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
