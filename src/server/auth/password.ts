import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

// 32 MB of memory and three rounds for each try, as OWASP advises for scrypt.
const cost = { N: 2 ** 15, r: 8, p: 3, maxmem: 64 * 2 ** 20 };

const slowHash = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) => scrypt(password.normalize("NFKC"), salt, 32, cost, (error, hash) => (error ? reject(error) : resolve(hash))));

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt-15-8-3$${salt.toString("base64url")}$${(await slowHash(password, salt)).toString("base64url")}`;
}

export async function isPassword(password: string, stored: string): Promise<boolean> {
  const [kind, salt, hash] = stored.split("$");
  if (kind !== "scrypt-15-8-3" || !salt || !hash) throw new Error("The stored password has an unknown form");
  const expected = Buffer.from(hash, "base64url");
  const actual = await slowHash(password, Buffer.from(salt, "base64url"));
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
