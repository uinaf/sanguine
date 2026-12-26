type Page = { readonly after: number; readonly entries: ReadonlyArray<Uint8Array> };

/** The entries before the snapshot from which the room opened, for the readers that lack them. */
export type Older = {
  /** Nothing while the page is on its way. All readers hear when it is there. */
  readonly at: (position: number) => Uint8Array | undefined;
  /** Forgets the pages, when nobody needs them any more. */
  readonly forget: () => void;
};

/**
 * Reads one page at a time, and readers at one place share it. Who waits longest is next. `read` gives
 * nothing when the room has ended.
 */
export function newOlder(
  read: (after: number) => Promise<ReadonlyArray<Uint8Array> | undefined>,
  arrived: () => void,
  keptPages: number,
): Older {
  const wanted = new Set<number>();
  let pages: ReadonlyArray<Page> = [];
  let isReading = false;

  const find = (position: number): Page | undefined =>
    pages.find(({ after, entries }) => position > after && position <= after + entries.length);

  async function readNext(): Promise<void> {
    if (isReading) {
      return;
    }

    isReading = true;

    for (const position of wanted) {
      wanted.delete(position);

      if (find(position) === undefined) {
        const entries = await read(position - 1);

        if (entries === undefined) {
          return;
        }

        pages = [{ after: position - 1, entries }, ...pages].slice(0, keptPages);
        arrived();
      }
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
