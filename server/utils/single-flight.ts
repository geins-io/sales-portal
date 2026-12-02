interface Flight<T> {
  result: Promise<T>;
  settledAt?: number;
}

/**
 * Runs `fn` once per key, however many callers carry the key: callers that
 * arrive while the call is in flight, or up to `graceMs` after it settled, get
 * the same answer. A thrown error is not kept. Per process only; the oldest
 * entry goes once `maxEntries` are held.
 */
export function createSingleFlight<T>(
  graceMs: number,
  maxEntries = 5000,
): (key: string, fn: () => Promise<T>) => Promise<T> {
  const flights = new Map<string, Flight<T>>();

  function prune(now: number): void {
    for (const [key, flight] of flights) {
      if (flight.settledAt !== undefined && now - flight.settledAt >= graceMs) {
        flights.delete(key);
      }
    }
  }

  function makeRoom(): void {
    while (flights.size >= maxEntries) {
      const oldest = flights.keys().next().value;
      if (oldest === undefined) break;
      flights.delete(oldest);
    }
  }

  return (key, fn) => {
    prune(Date.now());
    const existing = flights.get(key);
    if (existing) return existing.result;

    const flight: Flight<T> = {
      result: fn().then(
        (result) => {
          flight.settledAt = Date.now();
          return result;
        },
        (error: unknown) => {
          flights.delete(key);
          throw error;
        },
      ),
    };
    makeRoom();
    flights.set(key, flight);
    return flight.result;
  };
}
