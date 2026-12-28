import type { Session } from "./incident.ts";

const escape = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export function page({
  current,
  initial,
  suggestion,
  proposed,
  comments,
  name,
}: Awaited<ReturnType<Session>>) {
  const { status, decision } = suggestion;
  const by = escape(decision?.by ?? "");
  const subject = `<input type="hidden" name="subject" value="${encodeURIComponent(suggestion.id)}" />`;

  const verdict = {
    open: "Approval records your decision. The incident stays as it is.",
    accepted: `${by} approved revision ${initial.revision}. The incident hasn’t changed.`,
    declined: `${by} requested changes. The agent needs to make a new suggestion.`,
    outdated: `Approval outdated. The on-call engineer changed the status after revision ${initial.revision}. A new suggestion needs a new review.`,
  };

  return `
    <section class="incident">
      <h1>Checkout failures</h1>
      <p>Current status · Revision ${current.revision}</p>
      <strong>${escape(current.node.status)}</strong>
    </section>
    <section>
      <h2>Monitoring agent’s suggestion</h2>
      <p class="change">${escape(initial.node.status)} → <strong>${escape(proposed)}</strong></p>
      <p>${escape(suggestion.note)}</p>
      <p role="status" tabindex="-1">${verdict[status]}</p>
      ${
        status === "open"
          ? `<form method="post">
        ${subject}
        <button name="action" value="approve">Approve</button>
        <button name="action" value="decline">Request changes</button>
      </form>`
          : ""
      }
      ${
        status === "accepted"
          ? `<form method="post">
        ${subject}
        <button name="action" value="update">Show the next on-call edit</button>
      </form>`
          : ""
      }
    </section>
    <section>
      <h2>Discussion</h2>
      <p><b>On call</b> Does that include mobile checkout?</p>
      ${comments.map(({ by: author, text }) => `<p><b>${escape(author)}</b> ${escape(text)}</p>`).join("")}
      <form method="post">
        ${subject}
        <label for="reply">Reply as ${escape(name)}</label>
        <input id="reply" name="text" required maxlength="400" pattern=".*\\S.*" />
        <button name="action" value="comment">Comment</button>
      </form>
    </section>`;
}
