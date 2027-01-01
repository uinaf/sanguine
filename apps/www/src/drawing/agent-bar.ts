import type { Mark } from "@sanguine.build/client/editor";
import type { OpenDrawing } from "@sanguine.build/client/drawing";

import { agentIn } from "./agents.ts";
import { button, element, label, paper } from "./controls.ts";

const post = (path: string, body: string): Promise<Response> =>
  fetch(path, { method: "POST", body, redirect: "error", cache: "no-store" });

const most = 4;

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

/** "Add agent", and a row for each agent that this page has seen: stop it, or take away all it drew. */
export function agentBar(room: Pick<OpenDrawing, "marks" | "peers" | "saveAll">) {
  const add = button("add-agent");
  const list = label("agents");
  const rows = new Map<string, ReturnType<typeof makeRow>>();
  const undone = new Set<string>();
  const erasing = new Set<string>();
  let adding = 0;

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

      const name = agentIn(writer);

      if (name !== undefined && !rows.has(writer)) {
        rows.set(writer, makeRow(writer, name));
      }

      say("Couldn’t undo everything. Try again.");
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
    list.append(row);

    return { row, halt };
  }

  function render(): void {
    const here = new Set(room.peers().map(({ writer }) => writer));

    for (const writer of undone) {
      erase(writer);
    }

    for (const writer of here) {
      const name = agentIn(writer);

      if (name !== undefined && !rows.has(writer) && !undone.has(writer)) {
        rows.set(writer, makeRow(writer, name));
      }
    }

    for (const [writer, { row, halt }] of rows) {
      const isHere = here.has(writer);
      const isOld = rows.size > most && !isHere;

      halt.hidden = !isHere;

      if (undone.has(writer) || isOld) {
        row.remove();
        rows.delete(writer);
      }
    }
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
