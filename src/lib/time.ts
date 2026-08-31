/**
 * Truncate a unix timestamp to 00:00:00 UTC of the same day.
 *
 * Daily tables are keyed by this value, so every event in a day folds into one
 * row regardless of when in the day it happened.
 */
export function startOfDayUTC(unixSeconds: number | bigint): bigint {
  const seconds = Number(unixSeconds);
  const date = new Date(seconds * 1000);
  return BigInt(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) /
      1000,
  );
}
