const real = Date.now.bind(Date);

/** How far the time of day of this Worker is ahead. Import this file first, before somebody takes the clock. */
export const time = { ahead: 0 };

Date.now = () => real() + time.ahead;
