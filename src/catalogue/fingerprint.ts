/** A fingerprint as the database keeps it: made to length 1, because the models do not do that, and written as text. */
export function storedFingerprint(numbers: number[]): string {
  const length = Math.hypot(...numbers);
  if (numbers.length !== 512 || !Number.isFinite(length) || length < 1e-3) throw new Error("This is not a fingerprint");
  return `[${numbers.map((number) => number / length).join()}]`;
}
