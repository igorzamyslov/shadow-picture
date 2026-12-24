/**
 * An error whose message is a sentence for the person. Anything else that is thrown (a browser's
 * "Failed to fetch dynamically imported module", a bug) is for developers: it goes to the console,
 * and the page says something of its own.
 */

export class PlainError extends Error {}

/** What to say about `e`: its own words when they are meant for the person, else `otherwise`. */
export function plainWords(e: unknown, otherwise: string): string {
  if (e instanceof PlainError) return e.message;
  console.error(e);
  return otherwise;
}
