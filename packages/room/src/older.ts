import { eachEntryBytes } from "./budget.ts";

type Page = {
  readonly after: number;
  readonly entries: ReadonlyArray<Uint8Array>;
  readonly bytes: number;
};

/** The entries before the snapshot from which the room opened, for the readers that lack them. */
export type Older = {
  /** Nothing while the page is on its way. All readers hear when it is there. */
  readonly at: (position: number) => Uint8Array | undefined;
  /** Forgets the pages, when nobody needs them any more. */
  readonly forget: () => void;
};

/**
 * Reads one page at a time, and readers at one place share it. Who waits longest is next. `read` gives
 * nothing when the room has ended. The newest page stays, and others as long as all together fit.
 */
export function newOlder(
  read: (after: number) => Promise<ReadonlyArray<Uint8Array> | undefined>,
  arrived: () => void,
  keptBytes: number,
): Older {
  const wanted = new Set<number>();
  let pages: ReadonlyArray<Page> = [];
  let isReading = false;

  const find = (position: number): Page | undefined =>
    pages.find(({ after, entries }) => position > after && position <= after + entries.length);

  function keep(all: ReadonlyArray<Page>): void {
    let left = keptBytes;

    pages = all.filter(({ bytes }, index) => {
      left -= bytes;

      return index === 0 || left >= 0;
    });
  }

  async function readNext(): Promise<void> {
    if (isReading) {
      return;
    }

    isReading = true;

    for (const position of wanted) {
      if (find(position) !== undefined) {
        wanted.delete(position);
        continue;
      }

      const entries = await read(position - 1);

      if (entries === undefined) {
        return;
      }

      if (!wanted.delete(position)) {
        continue;
      }

      const bytes = entries.reduce((sum, { length }) => sum + length + eachEntryBytes, 0);

      keep([{ after: position - 1, entries, bytes }, ...pages]);
      arrived();
    }

    isReading = false;
  }

  return {
    at: (position) => {
      const page = find(position);

      if (page === undefined) {
        wanted.add(position);
        void readNext();

        return undefined;
      }

      if (pages[0] !== page) {
        pages = [page, ...pages.filter((other) => other !== page)];
      }

      return page.entries[position - page.after - 1];
    },
    forget: () => {
      pages = [];
      wanted.clear();
    },
  };
}
