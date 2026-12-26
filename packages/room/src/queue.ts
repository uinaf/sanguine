export type Queue<Item> = {
  readonly size: () => number;
  readonly first: () => Item | undefined;
  readonly add: (item: Item) => void;
  readonly take: () => Item | undefined;
};

/** An array moves all that is left with each `shift` when it is long. This one does so rarely. */
export function newQueue<Item>(): Queue<Item> {
  let items: Array<Item | undefined> = [];
  let start = 0;

  return {
    size: () => items.length - start,
    first: () => items[start],
    add: (item) => {
      items.push(item);
    },
    take: () => {
      const item = items[start];

      if (start < items.length) {
        items[start] = undefined;
        start += 1;
      }

      if (start * 2 > items.length) {
        items = items.slice(start);
        start = 0;
      }

      return item;
    },
  };
}
