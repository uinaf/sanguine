import { label, paper } from "../../apps/www/src/drawing/controls.ts";
import { drawings } from "./jumps.ts";
import type { openDrawing } from "./client.ts";

function action(text: string) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;

  return button;
}

export function sharedMenu(
  jumpTo: (id: string) => boolean,
  room: Awaited<ReturnType<typeof openDrawing>>,
  inspect: () => void,
) {
  const options = label("options");
  const share = action("Share");
  const feedback = document.createElement("div");
  feedback.setAttribute("role", "status");
  const link = document.createElement("input");
  link.readOnly = true;
  link.ariaLabel = "Canvas link";
  link.hidden = true;
  link.style.width = "100%";
  link.value = new URL("/", location.origin).href;

  share.onclick = async () => {
    try {
      await navigator.clipboard.writeText(link.value);
      link.hidden = true;
      feedback.textContent = "Link copied";
    } catch {
      feedback.textContent = "Copy this link:";
      link.hidden = false;
      link.focus();
      link.select();
    }
  };

  const recent = drawings();
  const mine = action("My drawings");
  const list = document.createElement("div");
  list.id = "my-drawings";
  list.hidden = true;
  list.style.padding = "0 12px";
  mine.ariaExpanded = "false";
  mine.setAttribute("aria-controls", list.id);
  label("zoom").after(share, feedback, link, mine, list);
  const summon = action("Summon artist");
  const picker = document.createElement("div");
  const runs = document.createElement("div");
  const result = document.createElement("div");
  result.setAttribute("role", "status");
  picker.hidden = true;
  picker.textContent = "Procedural sketches";
  summon.ariaExpanded = "false";
  summon.onclick = () => {
    picker.hidden = !picker.hidden;
    summon.ariaExpanded = String(!picker.hidden);
  };

  let asking = false;

  for (const name of ["Pip", "Moss", "Orbit", "Surprise"]) {
    const choice = action(name === "Surprise" ? "Surprise me" : name);
    choice.onclick = async () => {
      if (asking || !room.history()) {
        return;
      }

      asking = true;
      result.textContent = "Asking…";

      try {
        const response = await fetch("/artists", { method: "POST", headers: { "X-Artist": name } });
        result.textContent =
          response.status === 409
            ? "Artist busy"
            : response.ok
              ? "Request accepted"
              : "Artist unavailable";
      } catch {
        result.textContent = "No reply. Check the drawing.";
      } finally {
        asking = false;
      }
    };

    picker.append(choice);
  }

  list.after(summon, picker, result, runs);
  const report = action("Report selected stroke");
  const choose = action("Select a stroke to report");
  choose.hidden = true;
  choose.onclick = () => {
    options.hidePopover();
    inspect();
    paper.focus();
  };

  report.hidden = true;
  runs.after(choose, report);
  let selected: { id: string; history: string; position: number } | undefined;
  report.onclick = async () => {
    const mark = selected;

    if (!mark || report.disabled) {
      return;
    }

    report.disabled = true;
    result.textContent = "Reporting…";

    try {
      const response = await fetch(`/reports/${mark.position}`, {
        method: "POST",
        headers: {
          "X-Canvas-History": mark.history,
          "X-Canvas-Stroke": encodeURIComponent(mark.id),
        },
      });

      if (mark === selected) {
        result.textContent = response.status === 204 ? "Stroke reported." : "Report unavailable.";
      }
    } catch {
      if (mark === selected) {
        result.textContent = "Report unconfirmed.";
      }
    } finally {
      report.disabled = false;
    }
  };

  let previous = "";
  let current: ReadonlySet<string> = new Set();

  function show() {
    list.replaceChildren();
    const entries = recent.list();

    if (recent.temporary()) {
      const warning = document.createElement("div");
      warning.textContent = "Storage unavailable. New locations last only in this tab.";
      list.append(warning);
    }

    if (!entries.length) {
      list.append("No saved drawings in this browser.");
    }

    for (const { id, position } of entries) {
      const item = action(`Drawing at #${position}`);

      function unavailable() {
        item.disabled = true;
        item.textContent = `Drawing at #${position} unavailable`;
      }

      if (!current.has(id)) {
        unavailable();
      }

      item.onclick = () => {
        if (current.has(id) && jumpTo(id)) {
          options.hidePopover();
        } else {
          unavailable();
        }
      };

      list.append(item);
    }
  }

  mine.onclick = () => {
    list.hidden = !list.hidden;
    mine.ariaExpanded = String(!list.hidden);

    if (!list.hidden) {
      show();
    }
  };

  options.addEventListener("beforetoggle", (event) => {
    selected = undefined;
    report.hidden = true;

    if (event.newState === "open") {
      const id = paper.querySelector('[data-mark][aria-pressed="true"]')?.getAttribute("data-mark");
      const history = room.reportHistory();
      const { status, position } = room.notice();
      choose.hidden = !history || status !== "View only" || Boolean(id);

      if (id && history && (status === "Saved" || status === "View only")) {
        selected = { id, history, position };
        report.hidden = false;
      }
    }

    if (event.newState === "closed") {
      picker.hidden = true;
      summon.ariaExpanded = "false";
      result.textContent = "";
      list.hidden = true;
      mine.ariaExpanded = "false";
      feedback.textContent = "";
      link.hidden = true;
    }
  });

  return (author: string, position: number, confirmed: ReadonlySet<string>) => {
    current = confirmed;
    const history = room.history();
    summon.disabled = !history;
    const controls = room.artists();
    const next = JSON.stringify([author, history, controls.map(({ label }) => label)]);

    if (next !== previous) {
      previous = next;
      runs.replaceChildren(
        ...controls.map((item) => {
          const control = action(item.label);
          control.disabled = !history;
          control.onclick = async () => {
            control.disabled = true;

            try {
              await item.apply();
              result.textContent = "Saved";
            } catch (cause) {
              result.textContent = Error.isError(cause) ? cause.message : "Action unavailable";
            } finally {
              control.disabled = false;
            }
          };

          return control;
        }),
      );
    }

    if (recent.update(author, position, confirmed) && !list.hidden) {
      show();
    }
  };
}
