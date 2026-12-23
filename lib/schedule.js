/**
 * Time-of-day helper for the plugin's sleep window.
 *
 * The window is expressed in local hours, may wrap past midnight
 * (21 → 9 means "from 21:00 until 09:00 the next morning"), and is disabled
 * when both ends coincide or either value is not a valid hour.
 */

/** Convert an hour value (fractions allowed, e.g. `22.5`) to minutes of the day. */
function toMinutes(hour) {
  const value = Number(hour);
  if (!Number.isFinite(value) || value < 0 || value > 24) return undefined;
  return Math.round(value * 60) % 1440;
}

/**
 * Whether the given instant falls inside the quiet window.
 * @param {Date} [now] instant to test; defaults to the current time.
 * @param {number} [fromHour] window start, local hour (0–24).
 * @param {number} [toHour] window end, local hour (0–24).
 * @returns {boolean} true when announcements should stay silent.
 */
export function isQuietHours(now = new Date(), fromHour = 21, toHour = 9) {
  const from = toMinutes(fromHour);
  const to = toMinutes(toHour);
  if (from === undefined || to === undefined || from === to) return false;
  const at = now.getHours() * 60 + now.getMinutes();
  return from < to ? at >= from && at < to : at >= from || at < to;
}

/**
 * Render the configured window for logs, e.g. `21:00–09:00`.
 * @param {number} fromHour window start.
 * @param {number} toHour window end.
 * @returns {string} a human-readable range, or `off`.
 */
export function describeQuietHours(fromHour, toHour) {
  const clock = (hour) => {
    const minutes = toMinutes(hour);
    if (minutes === undefined) return '--:--';
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  };
  const from = toMinutes(fromHour);
  const to = toMinutes(toHour);
  if (from === undefined || to === undefined || from === to) return 'off';
  return `${clock(fromHour)}–${clock(toHour)}`;
}
