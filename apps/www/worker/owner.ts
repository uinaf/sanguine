import type { Person } from "./profiles.ts";

const escaped = (text: string): string =>
  text.replaceAll(/[&<>"']/gu, (one) => `&#${one.codePointAt(0)};`);

const headers = {
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
};

const style =
  "body{font:16px/1.5 system-ui;max-width:36rem;margin:2rem auto;padding:0 1rem}li{margin:1rem 0}button{font:inherit;padding:.5rem 1rem}";

const page = (body: string): Response =>
  new Response(
    `<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>People</title><style>${style}</style><h1>People</h1>${body}</html>`,
    { headers },
  );

const button = (action: "remove" | "restore", writer: string, text: string): string =>
  `<form method="post" action="/owner/${action}"><input type="hidden" name="writer" value="${escaped(writer)}"><button>${text}</button></form>`;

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

    return page(
      `<p>Remove ${namesOf(person)}?${all} They can no longer see the drawing or draw on it. Their strokes stay.</p>${button("remove", writer, "Remove this person")}<p><a href="/owner">Cancel</a></p>`,
    );
  }

  return page(
    `<p>A name is also beside the cursor of somebody who draws.</p><ul>${people.map(row).join("")}</ul><p><a href="/">Back to the drawing</a></p>`,
  );
}
