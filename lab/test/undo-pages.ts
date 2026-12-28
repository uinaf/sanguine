import { join } from "node:path";

import type { RefusalReason } from "@sanguine.build/proto/v1";
import {
  type ClientMessage,
  decodeClientMessage,
  type Edit,
  encodeServerMessage,
  type Found,
  type ServerMessageKind,
} from "@sanguine.build/proto/v1";
import type { BrowserContext, Page } from "playwright";
import { build } from "vite";

import { bytesOf, created, entry, started } from "../../packages/core/test/words.ts";
import { entries, refused, welcome } from "../../packages/client/test/harness.ts";
import type { Asked, PageApi } from "../page/undo.ts";
import { look } from "./board.ts";

declare const pageApi: PageApi;

const origin = "http://localhost:4173";

/** The page of a checkout, as files. */
export async function buildUndoPage(checkout: string): Promise<Map<string, string | Buffer>> {
  const root = join(checkout, "lab/page");

  const built = await build({
    ...{ root, configFile: false, logLevel: "warn" },
    build: {
      ...{ write: false, target: "esnext" },
      rolldownOptions: { input: join(root, "undo.ts"), output: { entryFileNames: "main.js" } },
    },
  });

  if (!("output" in built)) {
    throw new Error("the page did not build");
  }

  return new Map(
    built.output.map((file) => [
      `/${file.fileName}`,
      file.type === "chunk" ? file.code : Buffer.from(file.source),
    ]),
  );
}

type Files = Awaited<ReturnType<typeof buildUndoPage>>;

const typeOf = (path: string): string =>
  path.endsWith(".js") ? "text/javascript" : "application/wasm";

export const runs = [
  entry("S1/s", "ann", [created("one", { x: 0 })]),
  started("P1/p", "planner 2/ann", "First"),
  started("P2/p", "planner 3/ann", "Second"),
];

/** What the test says in place of a server. It answers nothing else. */
export type Script = {
  /** For a page that has no id yet. */
  readonly clientId?: string;
  /** Gives a new id to a page that has one. */
  readonly isForgetful?: boolean;
  readonly answer?: Found["outcome"];
  readonly refusal?: keyof typeof RefusalReason;
  /** Runs in the page before its own code. */
  readonly before?: () => void;
};

export type UndoPage = {
  readonly page: Page;
  readonly sent: () => ReadonlyArray<Edit>;
  readonly asked: () => ReadonlyArray<ClientMessage>;

  readonly adds: (what: Asked) => Promise<string>;
  readonly again: (key: string, what: Asked) => Promise<string>;
  readonly drops: (key: string) => Promise<void>;
  readonly list: () => ReturnType<typeof readList>;
};

const readList = (page: Page) => page.evaluate(() => pageApi.list());

export async function openUndoPage(
  context: BrowserContext,
  files: Files,
  { clientId = "A", isForgetful = false, answer, refusal, before }: Script = {},
): Promise<UndoPage> {
  const page = await context.newPage();
  const said: Array<ClientMessage> = [];

  if (before !== undefined) {
    await page.addInitScript(before);
  }

  await page.route(`${origin}/**`, async (route) => {
    const { pathname } = new URL(route.request().url());
    const file = files.get(pathname);

    await route.fulfill(
      pathname === "/"
        ? { contentType: "text/html", body: '<script type="module" src="/main.js"></script>' }
        : file === undefined
          ? { status: 404 }
          : { contentType: typeOf(pathname), body: file },
    );
  });
  await page.routeWebSocket(/\/canvas$/u, (line) => {
    const tells = (...kinds: ReadonlyArray<ServerMessageKind>) => {
      for (const kind of kinds) {
        const message = encodeServerMessage({ kind });

        if (!message.ok) {
          throw new Error(`the test made a wrong message: ${message.refusal.field}`);
        }

        line.send(Buffer.from(message.bytes));
      }
    };

    line.onMessage((data) => {
      if (Buffer.from(data).toString() === "ping") {
        line.send("pong");

        return;
      }

      const message = decodeClientMessage(new Uint8Array(Buffer.from(data)));

      if (!message.ok) {
        throw new Error(
          `the page sent a message that the schema refuses: ${JSON.stringify(message.refusal)} ${Buffer.from(data).toString("hex")}`,
        );
      }

      said.push(message.value);

      const { kind } = message.value;

      if (kind.case === "hello") {
        const known = isForgetful ? "" : kind.value.clientId;

        tells(welcome(runs.length, known || clientId), entries(0, ...runs.map(bytesOf)));
      } else if (kind.case === "edit" && refusal !== undefined) {
        const reply = refused(kind.value.number, refusal);

        if (reply.case === "answer") {
          tells({ case: "answer", value: { ...reply.value, clientId: kind.value.clientId } });
        }
      } else if (kind.case === "question" && answer !== undefined) {
        const { editNumber, random } = kind.value;

        tells({ case: "found", value: { editNumber, random, outcome: answer } });
      }
    });
  });
  await page.goto(`${origin}/`);
  await page.waitForFunction(() => document.title === "open");
  await look(
    () => page.evaluate(() => pageApi.look()),
    ({ connection, runs: count, mayUndo }) =>
      connection === "live" && count === 2 && (before !== undefined || mayUndo === "yes"),
  );

  return {
    page,
    sent: () => said.flatMap(({ kind }) => (kind.case === "edit" ? [kind.value] : [])),
    asked: () => said.filter(({ kind }) => kind.case === "question"),
    adds: (what) => page.evaluate((name) => pageApi.add(name), what),
    again: (key, what) =>
      page.evaluate(([one, two]) => pageApi.again(one, two), [key, what] as const),
    drops: (key) => page.evaluate((name) => pageApi.drop(name), key),
    list: () => readList(page),
  };
}

type RecordOf<T> =
  | { edits: Array<{ edit: T }>; unseen: Array<{ edit: T }> }
  | { states: Array<string> };

export type Plain = Record<string, RecordOf<{ hex: string }>>;

/** Every record of the device. Bytes are in hex. */
export const readDevice = (page: Page): Promise<Plain> =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const opening = indexedDB.open("sanguine undo");

        opening.addEventListener("error", () => {
          reject(new Error("the device does not open", { cause: opening.error }));
        });
        opening.addEventListener("success", () => {
          const reading = opening.result.transaction("tabs");

          const cursor: IDBRequest<(IDBCursor & { value: RecordOf<Uint8Array> }) | null> = reading
            .objectStore("tabs")
            .openCursor();

          const found: Plain = {};

          cursor.addEventListener("success", () => {
            if (cursor.result !== null) {
              const record = cursor.result.value;
              const digits = 16;

              const encode = ({ edit, ...rest }: { edit: Uint8Array }) => ({
                ...rest,
                edit: {
                  hex: Array.from(edit, (byte) => byte.toString(digits).padStart(2, "0")).join(""),
                },
              });

              found[String(cursor.result.key)] =
                "states" in record
                  ? record
                  : {
                      ...record,
                      edits: record.edits.map(encode),
                      unseen: record.unseen.map(encode),
                    };
              cursor.result.continue();
            }
          });
          reading.addEventListener("complete", () => {
            opening.result.close();
            resolve(found);
          });
        });
      }),
  );

/** Puts records on the device before any page of the canvas opens. */
export async function fillUndoDevice(
  context: BrowserContext,
  records: Readonly<Plain>,
): Promise<void> {
  const page = await context.newPage();

  await page.route(`${origin}/**`, (route) =>
    route.fulfill({ contentType: "text/html", body: "" }),
  );
  await page.goto(`${origin}/`);
  await page.evaluate(
    (all) =>
      new Promise<void>((resolve, reject) => {
        const opening = indexedDB.open("sanguine undo", 1);

        opening.addEventListener("error", () => {
          reject(new Error("the device does not open", { cause: opening.error }));
        });
        opening.addEventListener("upgradeneeded", () => {
          opening.result.createObjectStore("tabs");
        });
        opening.addEventListener("success", () => {
          const writing = opening.result.transaction("tabs", "readwrite");

          const digits = 16;

          const decode = ({ edit, ...rest }: { edit: { hex: string } }) => ({
            ...rest,
            edit: Uint8Array.from(edit.hex.match(/../gu) ?? [], (byte) =>
              Number.parseInt(byte, digits),
            ),
          });

          for (const [name, value] of Object.entries(all)) {
            writing
              .objectStore("tabs")
              .put(
                "states" in value
                  ? value
                  : { ...value, edits: value.edits.map(decode), unseen: value.unseen.map(decode) },
                name,
              );
          }

          writing.addEventListener("complete", () => {
            opening.result.close();
            resolve();
          });
        });
      }),
    records,
  );
  await page.close();
}
