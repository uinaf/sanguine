import { heart, wings } from "./art.ts";
import { surface, type Tool } from "./drawing/surface.ts";
import { openDrawing } from "./room/ink.ts";

function element<T extends Element>(selector: string) {
  const node = document.querySelector<T>(selector);

  if (!node) {
    throw new Error(`Missing ${selector}`);
  }

  return node;
}

const button = (id: string) => element<HTMLButtonElement>(`#${id}`);
const label = (id: string) => element<HTMLElement>(`#${id}`);
const paper = element<SVGSVGElement>("#paper");
const cursor = label("cursor");
const hint = label("hint");
const action = button("action");
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const zoomStep = () => (innerWidth < 700 ? 1.7 : 1.2);

function pointAtStroke(id: string) {
  const path = paper.querySelector<SVGPathElement>(`[data-mark="${CSS.escape(id)}"] path`);
  const matrix = path?.getScreenCTM();

  if (!path || !matrix || reduced.matches) {
    cursor.hidden = true;

    return;
  }

  const point = path.getPointAtLength(path.getTotalLength()).matrixTransform(matrix);
  cursor.classList.toggle("left", point.x > innerWidth - 84);
  cursor.style.left = `${point.x}px`;
  cursor.style.top = `${point.y}px`;
  cursor.hidden = false;
}

type Phase = "ready" | "drawing" | "drawn" | "restarting" | "restarted" | "undoing" | "finished";

function connect(room: Awaited<ReturnType<typeof openDrawing>>) {
  let phase: Phase = "ready";
  let selected: string | null = null;
  let pending = 0;
  let edited = false;
  let failedEdit: Promise<void> | undefined;
  let connection: "live" | "paused" | "resuming" = "live";
  const pause = button("pause");
  const save = label("save");
  const problem = label("problem");
  const seen = new Set<string>();
  const dialog = element<HTMLDialogElement>("dialog");

  function selection(id: string | null) {
    selected = id;
    const mark = room.marks().find((item) => item.id === id && item.ink);
    label("author").textContent = mark
      ? `Selected · ${mark.writer === "Planner" ? "Agent" : mark.writer}`
      : "";
  }

  function buttons() {
    if (room.stopped.aborted) {
      action.hidden = true;
      pause.disabled = true;
      button("download").disabled = false;
      save.textContent = "Room stopped";

      return;
    }

    const busy = phase === "drawing" || phase === "restarting" || phase === "undoing";
    action.disabled = pending > 0 || connection !== "live" || busy;
    pause.disabled = busy || connection === "resuming";
    button("download").disabled = action.disabled;
    const state = room.saveState();

    if (connection === "paused") {
      save.textContent = `Paused · ${state.waiting} waiting`;
    } else if (connection === "resuming") {
      save.textContent = "Reconnecting…";
    } else if (state.why !== null) {
      save.textContent = "Waiting for the room";
    } else if (state.state === "on_this_device") {
      save.textContent = "Waiting in this tab";
    } else if (pending || state.state === "saving") {
      save.textContent = "Saving…";
    } else if (problem.hidden && (edited || phase !== "ready")) {
      save.textContent = "Saved in this tab";
    } else {
      save.textContent = "";
    }
  }

  const example = element<SVGSVGElement>("#example");

  const view = surface(
    paper,
    {
      select: selection,
      zoom(percent) {
        button("fit").textContent = `${Math.round(percent)}%`;
        cursor.hidden = true;
      },
      save(id, ink) {
        pending++;
        buttons();
        const previousFailure = failedEdit;
        const write = id === null ? room.add(ink) : room.change(id, ink);
        void write
          .then(() => {
            edited = true;

            if (previousFailure && previousFailure === failedEdit && !room.stopped.aborted) {
              failedEdit = undefined;
              problem.hidden = true;
              problem.textContent = "";
            }
          })
          .catch((error: unknown) => {
            if (room.stopped.aborted) {
              return;
            }

            failedEdit = write;
            problem.textContent = `Edit failed. ${error instanceof Error ? error.message : "Try again."}`;
            problem.hidden = false;
          })
          .finally(() => {
            pending--;
            buttons();
          });
      },
    },
    example.getScreenCTM(),
  );

  const plan = document.createElementNS("http://www.w3.org/2000/svg", "g");
  plan.id = "plan";
  plan.setAttribute("aria-hidden", "true");

  const planned = wings.map(({ d, width }) => {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    path.setAttribute("stroke-width", String(width));
    plan.append(path);

    return path;
  });

  paper.prepend(plan);

  function render() {
    buttons();
    const marks = room.marks();
    view.render(marks);
    selection(selected);

    if (phase === "drawing") {
      for (const [index, mark] of marks.entries()) {
        if (mark.writer === "Planner" && !seen.has(mark.id)) {
          seen.add(mark.id);
          planned[index]?.remove();
          pointAtStroke(mark.id);
          action.textContent = `Drawing ${seen.size} / ${wings.length}`;
        }
      }
    }
  }

  const tools = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-tool]"));
  const names: Array<Tool> = ["select", "pen", "arrow", "box", "ellipse", "eraser", "hand"];
  paper.onpointerdown = () => paper.classList.remove("keyboard");
  paper.onkeydown = () => paper.classList.add("keyboard");

  for (const control of tools) {
    const tool = names.find((name) => name === control.dataset["tool"]);

    if (!tool) {
      throw new Error("Unknown drawing tool");
    }

    if (control.ariaPressed === "true") {
      view.tool(tool);
    }

    control.onclick = (event) => {
      view.tool(tool);

      for (const other of tools) {
        other.setAttribute("aria-pressed", String(other === control));
      }

      paper.classList.toggle("keyboard", event.detail === 0);
      paper.focus();
    };
  }

  for (const color of ["red", "white"] as const) {
    if (button(color).ariaPressed === "true") {
      view.color(color);
    }

    button(color).onclick = () => {
      view.color(color);
      button("red").setAttribute("aria-pressed", String(color === "red"));
      button("white").setAttribute("aria-pressed", String(color === "white"));
      button("swatch").ariaLabel = `Ink color: ${color}`;
      label("colors").hidePopover();
      button("swatch").focus();
    };
  }

  button("in").onclick = () => view.zoom(zoomStep());
  button("out").onclick = () => view.zoom(1 / zoomStep());
  button("fit").onclick = () => view.fit();
  button("about").onclick = () => dialog.showModal();
  pause.onclick = async () => {
    dialog.close();

    if (connection === "live") {
      connection = "paused";
      pause.textContent = "Resume connection";
      room.pause();
    } else {
      connection = "resuming";
      buttons();

      try {
        await room.resume();
        connection = "live";
        pause.textContent = "Pause connection";
      } catch {
        if (room.stopped.aborted) {
          return;
        }

        room.pause();
        connection = "paused";
        hint.textContent = "Couldn’t reconnect. Retry from How it works.";
      }
    }

    buttons();
  };

  button("download").onclick = async () => {
    try {
      const data = JSON.stringify(await room.receipt());
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob([data], { type: "application/json" }));
      link.download = "sanguine.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
    } catch {
      dialog.close();
      hint.textContent = "Couldn’t read the saved drawing. Try downloading again.";
    }
  };

  action.onclick = async () => {
    try {
      if (phase === "ready") {
        phase = "drawing";

        if (view.moved()) {
          view.fit();
        }

        plan.classList.add("drawing");
        buttons();
        hint.textContent = "Choose Select to drag a feather.";
        await room.play(
          wings.map((stroke) => JSON.stringify(stroke)),
          reduced.matches ? 0 : 115,
        );
        phase = "drawn";
        hint.textContent = "Use Select to move a feather. Restart keeps your drawing.";
        action.textContent = "Restart room";
      } else if (phase === "drawn") {
        phase = "restarting";
        buttons();
        hint.textContent = "Reopening the saved drawing…";
        await room.restart();
        phase = "restarted";
        hint.textContent = "Room reopened. Undo the agent to see which strokes stay.";
        action.textContent = "Undo agent";
      } else if (phase === "restarted") {
        phase = "undoing";
        buttons();
        await room.undo();
        phase = "finished";
        const kept = room.marks().filter((mark) => mark.writer === "You" && mark.ink).length;
        hint.textContent = kept
          ? `Agent undone. You kept ${kept} ${kept === 1 ? "stroke" : "strokes"}.`
          : "Agent undone. Keep drawing.";
        action.hidden = true;
      }
    } catch (error) {
      failedEdit = undefined;
      problem.textContent = error instanceof Error ? error.message : "The room stopped responding.";
      problem.hidden = false;
      hint.textContent = "Download the saved drawing before reloading.";
      action.hidden = true;
      phase = "finished";
    } finally {
      plan.remove();
      cursor.hidden = true;
      buttons();
    }
  };

  function stopped() {
    view.dispose();
    paper.setAttribute("inert", "");
    label("tools").inert = true;
    label("colors").hidePopover();
    label("zoom").inert = true;
    problem.textContent = "Editing stopped. Unsaved edits may be missing.";
    problem.hidden = false;
    hint.textContent = "Download saved strokes from How it works before reloading.";
    buttons();
  }

  room.stopped.addEventListener("abort", stopped, { once: true });
  const unsubscribe = room.subscribe(render);
  render();
  window.addEventListener("pagehide", (event) => {
    if (!event.persisted) {
      room.stopped.removeEventListener("abort", stopped);
      unsubscribe();
      view.dispose();
      void room.close();
    }
  });
}

export async function start() {
  const loading = label("loading");
  const retry = button("retry");
  loading.hidden = false;
  loading.textContent = "Opening a private canvas…";
  retry.hidden = true;

  try {
    const room = await openDrawing(heart.map((stroke) => JSON.stringify(stroke)));
    window.scrollTo(0, 0);
    label("studio").hidden = false;

    try {
      connect(room);
    } catch (error) {
      await room.close();
      throw error;
    }

    label("fallback").hidden = true;
    label("controls").inert = false;
  } catch (error) {
    label("studio").hidden = true;
    loading.textContent = "Drawing is unavailable. The picture above is a static example.";
    retry.hidden = false;
    retry.onclick = start;
    loading.title = error instanceof Error ? error.message : "Room startup failed";
  }
}
