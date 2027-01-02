import { button as formButton, escaped, ownerHtml } from "./owner-page.ts";
import type { Person } from "./profiles.ts";

const button = (action: "remove" | "restore", writer: string, text: string): string =>
  formButton(action, "writer", writer, text);

function row({ writer, seen, isHere, state }: Person): string {
  const at = new Date(seen).toISOString().slice(0, 16).replace("T", " ");
  const about = `<b>${escaped(writer)}</b>, ${isHere ? "here now, " : ""}last opened the page ${at} UTC`;

  switch (state) {
    case "welcome":
      return `<li>${about}<br><a href="/owner?remove=${encodeURIComponent(writer)}">Remove…</a>`;
    case "ending":
      return `<li>${about}<br>Shut out, but the drawing has not stored it yet. ${button("remove", writer, "Try again")}`;
    case "removed":
      return `<li>${about}<br>Removed. ${button("restore", writer, "Let back in")}`;
  }
}

/** It has no script. `asked` is the name of somebody whom the owner is about to remove. */
export function ownerPage(people: ReadonlyArray<Person>, asked: string): Response {
  if (people.some(({ writer, state }) => writer === asked && state === "welcome")) {
    return ownerHtml(
      "People",
      `<p>Remove <b>${escaped(asked)}</b>? This browser can no longer see the drawing or draw on it. Its strokes stay.</p>${button("remove", asked, "Remove this person")}<p><a href="/owner">Cancel</a></p>`,
    );
  }

  return ownerHtml(
    "People",
    `<p>A name is also beside the cursor of somebody who draws.</p><ul>${people.map(row).join("")}</ul><p><a href="/owner/marks">Marks</a> · <a href="/">Back to the drawing</a></p>`,
  );
}
