/** A fingerprint of the wrong length, of nothing but zeros, or with a missing number, matches nothing. The phone and the server use this one rule. (The copy makes gaps visible, which `every` skips.) */
export function fingerprintWorks(print: number[], length: number): boolean {
  return print.length === length && [...print].every(Number.isFinite) && print.some((value) => Math.abs(value) > 1e-6);
}

/** A fingerprint as the database keeps it: made to length 1, because the models do not do that, and written as text. */
export function storedFingerprint(numbers: number[]): string {
  if (!fingerprintWorks(numbers, 512)) throw new Error("This is not a fingerprint");
  const largest = Math.max(...numbers.map(Math.abs)); // first, so that very large numbers do not become endless
  const shares = numbers.map((number) => number / largest);
  const length = Math.hypot(...shares);
  return `[${shares.map((share) => share / length).join()}]`;
}
