/** How many recently used companies the picker shows on top. */
export const RECENT_LIMIT = 3;

/** Per rep, per browser: the API keeps no history of what a rep opened. */
export function recentKey(repId: string): string {
  return `sales-rep-recent:${repId}`;
}

/** The stored ids with `id` first, each once, at most `RECENT_LIMIT`. */
export function withRecent(ids: readonly string[], id: string): string[] {
  return [id, ...ids.filter((other) => other !== id)].slice(0, RECENT_LIMIT);
}
