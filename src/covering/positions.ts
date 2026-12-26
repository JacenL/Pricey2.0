// Tiny Lens Small 1b6f82f, int8 only. Run AFTER verifying the published SHA-256.
// The browser build lacks Cast to double. The two position tables are immediately
// cast to float for sin/cos. Their results only widen for Concat, then narrow
// again. Store these constants as float and keep those operations in float.
// No learned parameter changes. Offsets are in the original ONNX protobuf.
export async function floatPositions(bytes: Uint8Array<ArrayBuffer>) {
  if (bytes.length !== 7104569) throw new Error("Unexpected plate model");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const entries = 400 * 32;
  const saved = entries * 4;
  // All affected lengths stay the same number of base-128 digits.
  function shorten(at: number, amount: number) {
    let length = 0, factor = 1, p = at;
    do {
      const b = bytes[p++]!;
      length += (b & 127) * factor;
      factor *= 128;
    } while (bytes[p - 1]! & 128);
    length -= amount;
    for (let i = at; i < p; i++) {
      bytes[i] = (length & 127) | (i + 1 < p ? 128 : 0);
      length >>>= 7;
    }
  }
  // Four Cast targets and the seven corresponding graph type declarations.
  for (const at of [1065033, 1065201, 1065385, 1065569, 6948358, 6948893, 6977966, 6977990, 6978016, 6978042, 6978068]) {
    if (bytes[at] !== 11) throw new Error("Unexpected position type");
    bytes[at] = 1;
  }
  shorten(20, 2 * saved);
  const first = 2807721, second = 2910145;
  for (const start of [first, second]) {
    shorten(start - 23, saved);
    bytes[start - 14] = 1;
    shorten(start - 3, saved);
    for (let i = 0; i < entries; i++) view.setFloat32(start + 4 * i, view.getFloat64(start + 8 * i, true), true);
  }
  bytes.copyWithin(first + saved, first + 2 * saved, second + saved);
  bytes.copyWithin(second, second + 2 * saved);
  const result = bytes.subarray(0, bytes.length - 2 * saved);
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", result));
  const hex = Array.from(hash, b => b.toString(16).padStart(2, "0")).join("");
  if (hex !== "21757d373645003c498a0b265a9f58c7851873fd84266db531a094be376fb9fc") {
    throw new Error("Unexpected plate conversion");
  }
  return result;
}
