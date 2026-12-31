import { may, readPass, signAgentPass, signPass } from "@sanguine.build/access";
import { defineCanvas, defineNode, field } from "@sanguine.build/core/define";
import { openReview, openReviewSubject } from "@sanguine.build/room/review";
import { object, parse, string } from "valibot";

const Incident = defineNode("incident", {
  fields: { status: field.string() },
  size: { width: 320, height: 96 },
});

const Board = defineCanvas("board", { nodes: [Incident] });

const moment = () => ({ now: Date.now(), position: 0 });

export async function openIncident(module: WebAssembly.Module) {
  const history = crypto.randomUUID();
  const place = { history, canvas: Board.name, secrets: [crypto.randomUUID()] as const };
  const save = await openReviewSubject(module, Board, history, "on-call");
  const initial = await save(Incident.create({ status: "Investigating" }));
  let current = initial;

  const book = openReview({
    canvas: Board,
    history,
    requireAgentApproval: true,
    moment,
    target: (id) =>
      id === current.node.id ? { type: current.node.type, revision: current.revision } : undefined,
  });

  async function verify(token: string) {
    const result = await readPass(token, place);

    if (result.tag !== "pass") {
      throw new Error("Cannot open this review");
    }

    return result.pass;
  }

  const from = await signPass({
    ...place,
    position: initial.revision,
    person: { id: "ops", name: "Operations" },
    can: ["view", "suggest"],
  });

  const agent = await verify(
    await signAgentPass({
      secrets: place.secrets,
      from,
      agent: { id: "monitor", name: "Monitor" },
    }),
  );

  const proposal = book
    .forPass(agent)
    .suggest(Incident.update(initial.node, { status: "Resolved" }), {
      note: "Checkout errors fell to zero after the rollback.",
    });

  const comments: Array<{ by: string; text: string }> = [];

  return async (name: string, action = "read", text = "", id = proposal.id) => {
    const person = await verify(
      await signPass({
        ...place,
        position: current.revision,
        person: { id: name, name },
        can: ["view", "approve", "comment"],
      }),
    );

    const review = book.forPass(person);
    const before = review.read(id);

    if (
      action === "comment" &&
      may(person, "comment", moment()) === "yes" &&
      text.trim() &&
      text.length <= 400
    ) {
      comments.push({ by: name, text: text.trim() });
    } else if (action === "approve" && before.status === "open") {
      review.approve(id);
    } else if (action === "decline" && before.status === "open") {
      review.decline(id);
    } else if (action === "update" && before.status === "accepted") {
      current = await save(Incident.update(current.node, { status: "Errors recurring" }));
    } else if (action !== "read") {
      throw new Error("Check the latest review and try again.");
    }

    const suggestion = review.read(id);
    const [change] = suggestion.changes;

    if (change?.kind !== "update") {
      throw new Error("Expected one status change");
    }

    const proposed = parse(object({ status: string() }), change.fields).status;

    return { current, initial, suggestion, proposed, comments, name };
  };
}

export type Session = Awaited<ReturnType<typeof openIncident>>;
