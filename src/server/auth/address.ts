import { isIPv4, isIPv6 } from "node:net";

/**
 * Where a password try comes from. Vercel sets this header itself and replaces whatever a visitor sends.
 * One IPv6 customer owns a whole /64 block, so the block counts as one address.
 */
export function addressOf(headers: Headers, env: Record<string, string | undefined> = process.env): string {
  if (!env.VERCEL) return "local";
  const address = headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() ?? "";
  const mapped = /^::ffff:([\d.]+)$/i.exec(address)?.[1] ?? address;
  if (isIPv4(mapped)) return mapped;
  if (!isIPv6(address)) return "unknown";
  const [head = "", tail] = address.toLowerCase().split("%")[0]!.split("::");
  const groups = (part: string | undefined) => (part ? part.split(":") : []);
  const before = groups(head);
  const missing = tail === undefined ? 0 : 8 - before.length - groups(tail).length;
  const all = [...before, ...Array<string>(Math.max(0, missing)).fill("0"), ...groups(tail)];
  return `${all.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}
