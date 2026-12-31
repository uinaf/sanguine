import { ask, openCore, StateCopy } from "@sanguine.build/core";
import {
  type AnyCanvas,
  type ChangeFor,
  readNode,
  writeChanges,
} from "@sanguine.build/core/define";
import { encodeEditContent } from "@sanguine.build/proto/v1";

export { openReview, type Review, type ReviewOptions, type Suggestion } from "./review.ts";

/** A private, in-memory canvas with one subject and one trusted writer. Save a create, then updates. */
export async function openReviewSubject<C extends AnyCanvas>(
  module: WebAssembly.Module,
  canvas: C,
  history: string,
  writer: string,
) {
  const core = await openCore(module);
  const log: Array<Uint8Array> = [];
  let subjectType: string | undefined;
  const clientId = crypto.randomUUID();
  const seed = new TextEncoder().encode(`initialize:${history}`);
  const initial = new Uint8Array(await crypto.subtle.digest("SHA-256", seed)).slice(0, 16);
  const bytes = new Uint8Array(24);
  bytes.set(initial, 6);

  const id = btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_");

  async function save(change: ChangeFor<C>) {
    if (
      log.length === 0 ? change.kind !== "create" : change.kind !== "update" || change.node !== id
    ) {
      throw new Error("Create the subject once, then update that node");
    }

    if (subjectType !== undefined && change.type !== subjectType) {
      throw new Error("The update must match the subject type");
    }

    const written = writeChanges(canvas, [change], () => id);

    if (written.tag === "invalid") {
      throw new Error(written.message);
    }

    const content = {
      changes: written.changes,
      madeIn: history,
      madeAt: log.length,
      random: log.length === 0 ? initial : crypto.getRandomValues(new Uint8Array(16)),
      run: 0,
      countsIn: "",
    };

    const encoded = encodeEditContent(content);

    if (!encoded.ok) {
      throw new Error("Cannot encode subject");
    }

    const digest = new Uint8Array(
      await crypto.subtle.digest("SHA-256", Uint8Array.from(encoded.bytes)),
    );

    const number = content.madeAt + 1;

    const proposal = {
      sender: { id: writer },
      oldestOpenEdit: number,
      edit: { ...content, clientId, number, digest },
    };

    if (log.length !== content.madeAt) {
      throw new Error("Subject changed during the edit");
    }

    const batch = ask(core, {
      case: "decide",
      value: { proposals: [proposal], savedAt: Date.now(), heldIds: [] },
    });

    if (batch.case !== "toStore" || batch.value.expectedHead !== log.length) {
      throw new Error("Cannot save subject");
    }

    log.push(...batch.value.entries);
    const result = ask(core, { case: "stored", value: { head: log.length } });

    if (result.case !== "released" || result.value.answers[0]?.outcome.case !== "saved") {
      throw new Error("Subject was not confirmed");
    }

    const view = ask(core, { case: "read", value: { copy: StateCopy.confirmed, page: 0 } });
    const object = view.case === "view" && view.value.objects[0];
    const node = object && readNode(canvas, object);

    if (!node || view.case !== "view") {
      throw new Error("Missing subject");
    }

    subjectType = node.type;

    return { node, revision: view.value.head };
  }

  return save;
}
