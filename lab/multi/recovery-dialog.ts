import { decode } from "../../apps/www/src/drawing/ink.ts";
import type { openDrawing } from "./client.ts";

function button(text: string, click: () => void) {
  const node = document.createElement("button");
  node.textContent = text;
  node.onclick = click;

  return node;
}

function describe(parent: HTMLElement, text: string) {
  const p = document.createElement("p");
  p.textContent = text;
  parent.append(p);
}

function preview(parent: HTMLElement, title: string, value: string | undefined) {
  const ink = value && decode(value);

  if (!ink) {
    describe(parent, `${title}: ${value === "" ? "erased" : "preview unavailable"}`);

    return;
  }

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", "100%");
  svg.setAttribute("height", "72");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", ink.d);
  path.setAttribute("stroke", ink.color);
  path.setAttribute("stroke-width", String(ink.width));
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("fill", "none");
  svg.append(path);
  parent.append(svg);
  const { x, y, width, height } = svg.getBBox();
  const pad = ink.width;
  svg.setAttribute("viewBox", `${x - pad} ${y - pad} ${width + 2 * pad} ${height + 2 * pad}`);
  describe(
    parent,
    `${title}: ${ink.color} stroke at ${Math.round(x + ink.x)}, ${Math.round(y + ink.y)}`,
  );
}

export function recoveryDialog(status: HTMLElement, room: Awaited<ReturnType<typeof openDrawing>>) {
  const dialog = document.createElement("dialog");
  dialog.setAttribute("aria-label", "Unsaved edits");
  const detail = document.createElement("section");
  const error = document.createElement("p");
  error.setAttribute("role", "alert");
  dialog.append(
    button("Close", () => dialog.close()),
    error,
    detail,
  );
  document.body.append(dialog);
  let selected = "";

  const check = button("Check unsaved edits", () => {
    error.textContent = "";
    dialog.showModal();
    render();
  });

  check.style.textDecoration = "underline";
  status.after(check);

  function render() {
    const { status: text, problem, author, unsaved } = room.notice();
    check.hidden = !unsaved && text !== "Check unsaved edits";
    status.hidden = text === "Check unsaved edits";
    status.textContent = text;
    status.dataset["writer"] = author;
    status.title = unsaved ? "" : problem;

    if (!dialog.open) {
      return;
    }

    detail.replaceChildren();
    const list = room.review();

    const index = Math.max(
      0,
      list.findIndex(({ edit }) => edit.id === selected),
    );

    const row = list[index];

    if (!row) {
      describe(detail, problem || text);

      return;
    }

    const { edit, current } = row;
    selected = edit.id;

    const outcome =
      edit.status === "refused"
        ? "Refused"
        : edit.code === "unknown"
          ? "Outcome unknown"
          : "Never sent";

    const heading = document.createElement("h2");
    heading.textContent = `${row.action} · ${outcome}`;
    detail.append(heading);
    describe(detail, `${index + 1} of ${list.length} · ${author} · ${edit.id.slice(0, 8)}`);

    if (current) {
      preview(detail, `Now, by ${current.writer}`, current.ink);
    }

    if (row.hidden) {
      describe(detail, "This stroke was removed. You can discard the local edit.");
    } else {
      preview(detail, "Your edit", row.ink);
    }

    describe(detail, edit.message);

    if (!edit.isOnDevice) {
      describe(detail, "Only this page has the edit. Closing it loses the change.");
    }

    if (edit.code === "unknown" && !row.hidden) {
      describe(detail, "It may already be saved. Sending it again could duplicate it.");
    } else if (edit.code === "never_sent" && !row.hidden) {
      describe(
        detail,
        row.canSend || !edit.canSendAgain
          ? edit.next
          : row.sameHistory
            ? "Sending is unavailable. Check access and the current drawing."
            : "This edit’s history does not match the current drawing.",
      );
    }

    const decide = (choice: "send" | "discard") => {
      error.textContent = "";
      void row
        .decide(choice, (message) => window.confirm(message))
        .catch((cause: unknown) => {
          error.textContent = Error.isError(cause) ? cause.message : "Couldn’t update this edit.";
        })
        .finally(render);
    };

    if (row.canSend) {
      detail.append(button("Send this edit", () => decide("send")));
    }

    if (row.available) {
      detail.append(button("Discard this edit", () => decide("discard")));
    }

    for (const delta of [-1, 1]) {
      const next = list[index + delta];

      if (next) {
        detail.append(
          button(delta < 0 ? "Previous edit" : "Next edit", () => {
            selected = next.edit.id;
            error.textContent = "";
            render();
          }),
        );
      }
    }
  }

  return {
    render,
    dispose() {
      check.remove();
      dialog.remove();
    },
  };
}
