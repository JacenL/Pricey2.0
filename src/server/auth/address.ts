import { isIPv4, isIPv6 } from "node:net";

/**
 * Where a password try comes from. Vercel sets this header itself and replaces whatever a visitor sends.
 * One IPv6 customer owns a whole /64 block, so the block counts as one address.
 */
export function addressOf(headers: Headers, env: Record<string, string | undefined> = process.env): string {
  if (!env.VERCEL) return "local";
  const address = headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() ?? "";
  if (isIPv4(address)) return address;
  if (!isIPv6(address)) return "unknown";
  const canonical = new URL(`http://[${address.split("%")[0]!}]`).hostname.slice(1, -1);
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical);
  if (mapped) {
    const hi = Number.parseInt(mapped[1]!, 16);
    const lo = Number.parseInt(mapped[2]!, 16);
    return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  const [head = "", tail] = canonical.split("::");
  const groups = (part: string | undefined) => (part ? part.split(":") : []);
  const before = groups(head);
  const missing = tail === undefined ? 0 : 8 - before.length - groups(tail).length;
  const all = [...before, ...Array<string>(Math.max(0, missing)).fill("0"), ...groups(tail)];
  return `${all.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}
