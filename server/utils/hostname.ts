/** Lowercased, one trailing dot dropped: `Shop.Example.` and `shop.example` name one host. */
export function canonicalHostname(hostname: string): string {
  const lower = hostname.toLowerCase();
  return lower.endsWith('.') ? lower.slice(0, -1) : lower;
}
