/** How far one connection has got in the log, and who waits for an entry on it. */
export function newArrivals() {
  const waiting = new Map<() => void, number>();
  let position = 0;

  return {
    position: () => position,
    reach: (next: number): void => {
      position = Math.max(position, next);

      for (const [act, at] of waiting) {
        if (at <= position) {
          waiting.delete(act);
          act();
        }
      }
    },
    when: (at: number, act: () => void): void => {
      if (at <= position) {
        act();
      } else {
        waiting.set(act, at);
      }
    },
  };
}
