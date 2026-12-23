import type { Device, Kept } from "@sanguine.build/client";
import { decodeEdit, encodeEdit } from "@sanguine.build/proto/v1";
import { array, number, object, parse, picklist, string } from "valibot";

const reloadMs = 1000;

const Stored = object({
  clientId: string(),
  historyId: string(),
  nextNumber: number(),
  edits: array(object({ edit: string(), state: picklist(["open", "sent", "saved"]) })),
});

const toText = (bytes: Uint8Array): string =>
  btoa(Array.from(bytes, (byte) => String.fromCodePoint(byte)).join(""));

const toBytes = (text: string): Uint8Array =>
  Uint8Array.from(atob(text), (letter) => letter.codePointAt(0) ?? 0);

function write({ edits, ...rest }: Kept): string {
  return JSON.stringify({
    ...rest,
    edits: edits.map(({ edit, state }) => {
      const encoded = encodeEdit(edit);

      if (!encoded.ok) {
        throw new Error(`an edit cannot be kept: ${encoded.refusal.field}`);
      }

      return { edit: toText(encoded.bytes), state };
    }),
  });
}

function read(text: string): Kept {
  const { edits, ...rest } = parse(Stored, JSON.parse(text));

  return {
    ...rest,
    edits: edits.map(({ edit, state }) => {
      const decoded = decodeEdit(toBytes(edit));

      if (!decoded.ok) {
        throw new Error(`a kept edit cannot be read: ${decoded.refusal.reason}`);
      }

      return { edit: decoded.value, state };
    }),
  };
}

function holds(name: string): Promise<boolean> {
  return new Promise((resolve) => {
    navigator.locks
      .request(name, { signal: AbortSignal.timeout(reloadMs) }, () => {
        resolve(true);

        return new Promise(() => {});
      })
      .catch(() => {
        resolve(false);
      });
  });
}

/**
 * What this tab keeps through a reload. A browser copies it into a duplicated tab, and two tabs
 * never share a client id. So only the tab that holds the lock goes on with it (E1).
 */
export async function openDevice(): Promise<Device> {
  const known = sessionStorage.getItem("tab");
  const isMine = known !== null && (await holds(known));

  if (!isMine) {
    const name = crypto.randomUUID();

    sessionStorage.clear();
    sessionStorage.setItem("tab", name);
    await holds(name);
  }

  return {
    load: async () => {
      const text = sessionStorage.getItem("kept");

      return text === null ? undefined : read(text);
    },
    keep: async (kept) => {
      sessionStorage.setItem("kept", write(kept));
    },
  };
}
