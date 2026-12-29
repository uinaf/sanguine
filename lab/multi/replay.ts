import { array, literal, object, parse, string } from "valibot";
import type { board } from "../../apps/www/src/drawing/board.ts";
import { button, label, paper } from "../../apps/www/src/drawing/controls.ts";
import type { openDrawing } from "./client.ts";
import { retryMs } from "./limits.ts";

export function replay(
  room: Awaited<ReturnType<typeof openDrawing>>,
  view: ReturnType<typeof board>,
  renderLive: () => void,
) {
  const start = document.createElement("button");
  start.textContent = "Replay";
  label("options").append(start);
  const bar = document.createElement("div");
  bar.className = "notice";
  bar.hidden = true;
  const slider = document.createElement("input");
  slider.type = "range";
  slider.ariaLabel = "Replay position";
  slider.min = "0";
  const back = document.createElement("button");
  back.textContent = "Return to live";
  bar.append(slider, back);
  label("studio").after(bar);
  const status = label("save");
  let history: string | undefined;
  let pending: AbortController | undefined;

  async function show(retry = true) {
    if (history === undefined) {
      return;
    }

    pending?.abort();
    pending = new AbortController();
    const { signal } = pending;
    const position = slider.valueAsNumber;
    status.textContent = "Loading replay…";
    view.render([]);

    try {
      const response = await fetch(`/replay/${position}`, {
        headers: { "X-Canvas-History": history },
        cache: "no-store",
        signal,
      });

      if (response.status === 429 && retry && !signal.aborted) {
        const timer = setTimeout(() => void show(false), retryMs);
        signal.addEventListener("abort", () => clearTimeout(timer), { once: true });

        return;
      }

      if (!response.ok) {
        throw new Error("Replay unavailable");
      }

      const result = parse(
        object({
          history: literal(history),
          position: literal(position),
          marks: array(object({ id: string(), writer: string(), ink: string() })),
        }),
        await response.json(),
      );

      if (!signal.aborted && room.history() === result.history) {
        view.render(result.marks);
        status.textContent = `Replay · ${position}`;
      }
    } catch {
      if (!signal.aborted) {
        status.textContent = "Replay unavailable";
      }
    }
  }

  start.onclick = () => {
    history = room.history();

    if (!history) {
      history = undefined;

      return;
    }

    label("options").hidePopover();
    room.pauseDrawing();
    label("studio").inert = true;
    label("controls").hidden = true;
    button("menu").disabled = true;
    button("undo").disabled = true;
    bar.hidden = false;
    slider.disabled = false;
    slider.max = String(room.notice().position);
    slider.value = slider.max;
    slider.focus();
    void show();
  };

  slider.oninput = () => void show();
  back.onclick = () => {
    pending?.abort();
    history = undefined;
    bar.hidden = true;
    room.join(paper);
    renderLive();
    label("controls").hidden = false;
    button("menu").disabled = false;
    button("menu").focus();
  };

  return {
    active() {
      if (history === undefined) {
        const { status: text } = room.notice();
        start.disabled = !room.history() || (text !== "Saved" && text !== "Connected");

        return false;
      }

      if (history !== room.history()) {
        pending?.abort();
        view.render([]);
        status.textContent = "Replay unavailable";
        slider.disabled = true;
      }

      return true;
    },
    close() {
      pending?.abort();
      bar.remove();
    },
  };
}
