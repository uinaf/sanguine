import { type Bytes, digestOf } from "../src/digest.ts";
import type { Save, SaveAnswer } from "../src/saves.ts";

const bytes = (text: string): Bytes => new TextEncoder().encode(text);

export type Tree = Readonly<Record<string, string>>;

/** `kept` are paths of which only the digest is sent. */
export async function saveOf(
  tree: Tree,
  rest: Partial<Save> & { kept?: ReadonlyArray<string> } = {},
): Promise<Save> {
  const { kept = [], ...others } = rest;

  const files = await Promise.all(
    Object.entries(tree).map(async ([path, text]) => ({
      ...{ path, digest: await digestOf(bytes(text)), size: bytes(text).length },
      ...(kept.includes(path) ? null : { content: async () => bytes(text) }),
    })),
  );

  return {
    ...{ author: "ada", run: "r1", artifact: "page", saveId: "s1", history: "now", base: null },
    ...{ runtime: "html", start: "index.html", files },
    ...others,
  };
}

export function revisionIn(answer: SaveAnswer): string {
  if (answer.tag !== "saved") {
    throw new Error(JSON.stringify(answer));
  }

  return answer.revision;
}

/** Two saves, the second one on top of the first. It names each when it is saved. */
export async function saveTwice(
  save: (save: Save) => Promise<SaveAnswer>,
  onSaved: (revision: string) => void = () => {},
): Promise<Array<string>> {
  const history = "history";

  const first = revisionIn(
    await save(await saveOf({ "index.html": "one", "a.css": "red" }, { history })),
  );

  onSaved(first);

  const next = { history, base: first, saveId: "s2", kept: ["a.css"] };

  const second = revisionIn(
    await save(await saveOf({ "index.html": "two", "a.css": "red" }, next)),
  );

  onSaved(second);

  return [first, second];
}
