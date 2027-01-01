import { button as formButton, escaped, ownerHtml } from "./owner-page.ts";
import type { Person } from "./profiles.ts";

const button = (action: "remove" | "restore", writer: string, text: string): string =>
  formButton(action, "writer", writer, text);

const namesOf = ({ writers }: Person): string => `<b>${writers.map(escaped).join(", ")}</b>`;

function row(person: Person): string {
  const [writer] = person.writers;
  const seen = new Date(person.seen).toISOString().slice(0, 16).replace("T", " ");
  const about = `${namesOf(person)}, last opened the page ${seen} UTC`;

  if (person.isOwner) {
    return `<li>${about} (you)`;
  }

  switch (person.state) {
    case "welcome":
      return `<li>${about}<br><a href="/owner?remove=${encodeURIComponent(writer)}">Remove…</a>`;
    case "ending":
      return `<li>${about}<br>Shut out, but the drawing has not stored it yet. ${button("remove", writer, "Try again")}`;
    case "removed":
      return `<li>${about}<br>Removed. ${button("restore", writer, "Let back in")}`;
  }
}

/** It has no script. `asked` is a name of the person whom the owner is about to remove. */
export function ownerPage(people: ReadonlyArray<Person>, asked: string | null): Response {
  const person = people.find(({ writers }) => writers.some((each) => each === asked));

  if (person?.state === "welcome" && !person.isOwner) {
    const [writer] = person.writers;
    const all = person.writers.length > 1 ? " These are the browsers of one person." : "";

    return ownerHtml(
      "People",
      `<p>Remove ${namesOf(person)}?${all} They can no longer see the drawing or draw on it. Their strokes stay.</p>${button("remove", writer, "Remove this person")}<p><a href="/owner">Cancel</a></p>`,
    );
  }

  return ownerHtml(
    "People",
    `<p>A name is also beside the cursor of somebody who draws.</p><ul>${people.map(row).join("")}</ul><p><a href="/owner/marks">Marks</a> · <a href="/">Back to the drawing</a></p>`,
  );
}
