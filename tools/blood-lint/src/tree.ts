import { CouldNotRun } from "../../exit.ts";

export type Node = {
  kind: string;
  role: string;
  access: string;
  lo: number;
  hi: number;
  text: string;
  kids: Array<Node>;
};

export type Parsed = { tag: "tree"; root: Node } | { tag: "refused"; at: number; reason: string };

const mark = { close: 0, open: 1, refused: 2 } as const;

export function decodeTree(bytes: Uint8Array): Parsed {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const words = new TextDecoder("utf-8", { fatal: true });
  const open: Array<Node> = [];
  let at = 0;

  const number = (): number => {
    at += 4;

    return view.getUint32(at - 4, true);
  };

  const text = (): string => {
    const length = number();

    at += length;

    return words.decode(bytes.subarray(at - length, at));
  };

  while (at < bytes.length) {
    const next = view.getUint8(at);

    at += 1;

    if (next === mark.refused) {
      return { tag: "refused", at: number(), reason: text() };
    }

    if (next === mark.open) {
      const [role, access, kind] = [text(), text(), text()];
      const node = { role, access, kind, lo: number(), hi: number(), text: text(), kids: [] };

      open.at(-1)?.kids.push(node);
      open.push(node);
    } else if (next === mark.close) {
      const closed = open.pop();

      if (closed !== undefined && open.length === 0 && at === bytes.length) {
        return { tag: "tree", root: closed };
      }
    } else {
      break;
    }
  }

  throw new CouldNotRun("the parser returned a broken tree");
}

export function kid(node: Node, role: string): Node | undefined {
  return node.kids.find((child) => child.role === role);
}

export function kidsOf(node: Node, role: string): Array<Node> {
  return node.kids.filter((child) => child.role === role);
}

export function lastName(dotted: string): string {
  return dotted.slice(dotted.lastIndexOf(".") + 1);
}

export function startsUpper(name: string): boolean {
  return /^[A-Z]/u.test(name);
}

export function dottedName(node: Node): string | undefined {
  switch (node.kind) {
    case "Path":
    case "Pinned":
      return node.text;
    case "Applied": {
      const base = kid(node, "base");

      return base === undefined ? undefined : dottedName(base);
    }

    case "Field": {
      const base = kid(node, "base");
      const before = base === undefined ? undefined : dottedName(base);

      return before === undefined ? undefined : `${before}.${node.text}`;
    }

    default:
      return undefined;
  }
}
