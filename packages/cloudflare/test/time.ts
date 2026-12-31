const real = Date.now.bind(Date);

type Time = { ahead: number; standsAt?: number | undefined };

/**
 * How far the time of day of this Worker is ahead, or the moment at which it stands still. Timers go on.
 * Import this file first, before somebody takes the clock.
 */
export const time: Time = { ahead: 0 };

Date.now = () => time.standsAt ?? real() + time.ahead;
