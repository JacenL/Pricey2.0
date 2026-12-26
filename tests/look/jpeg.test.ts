import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { cleanJpeg } from "@/look/jpeg";

async function makeRawRgb(width: number, height: number): Promise<Buffer> {
  const buf = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      buf[i] = (x * 7 + y * 3) & 0xff;
      buf[i + 1] = (x * 3 + y * 11) & 0xff;
      buf[i + 2] = (x * 13 + y * 5 + 40) & 0xff;
    }
  }
  return buf;
}

async function makeRawGray(width: number, height: number): Promise<Buffer> {
  const buf = Buffer.alloc(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      buf[y * width + x] = (x * 9 + y * 7) & 0xff;
    }
  }
  return buf;
}

function makeSegment(marker: number, payload: Uint8Array): Uint8Array {
  const len = payload.length + 2;
  const out = new Uint8Array(2 + len);
  out[0] = 0xff;
  out[1] = marker;
  out[2] = (len >> 8) & 0xff;
  out[3] = len & 0xff;
  out.set(payload, 4);
  return out;
}

function concatBytes(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function injectAfterSoi(jpeg: Uint8Array, extra: Uint8Array[]): Uint8Array {
  return concatBytes([jpeg.subarray(0, 2), ...extra, jpeg.subarray(2)]);
}

function injectBeforeEoi(jpeg: Uint8Array, extra: Uint8Array[]): Uint8Array {
  return concatBytes([
    jpeg.subarray(0, jpeg.length - 2),
    ...extra,
    jpeg.subarray(jpeg.length - 2),
  ]);
}

function bytesContainAscii(haystack: Uint8Array, needle: string): boolean {
  const n = Buffer.from(needle, "ascii");
  return Buffer.from(haystack).includes(n);
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function expectValidMinimalJpeg(
  width: number,
  height: number,
  components: 1 | 3 = 3,
): Uint8Array {
  const soi = new Uint8Array([0xff, 0xd8]);
  const dqt = makeSegment(0xdb, new Uint8Array(65));
  const sofPayload = new Uint8Array(6 + 3 * components);
  sofPayload[0] = 8; // precision
  sofPayload[1] = (height >> 8) & 0xff;
  sofPayload[2] = height & 0xff;
  sofPayload[3] = (width >> 8) & 0xff;
  sofPayload[4] = width & 0xff;
  sofPayload[5] = components;
  for (let c = 0; c < components; c++) {
    sofPayload[6 + c * 3] = c + 1;
    sofPayload[6 + c * 3 + 1] = 0x11;
    sofPayload[6 + c * 3 + 2] = 0;
  }
  const sof = makeSegment(0xc0, sofPayload);
  const sos = makeSegment(0xda, new Uint8Array([components, ...[1, 0, 2, 0, 3, 0].slice(0, components * 2), 0, 63, 0]));
  const data = new Uint8Array([0x12, 0x34, 0xff, 0x00, 0x56]);
  const eoi = new Uint8Array([0xff, 0xd9]);
  return concatBytes([soi, dqt, sof, sos, data, eoi]);
}

describe("cleanJpeg", () => {
  it("accepts baseline, progressive, gray, restart markers, 1x1 and 700x700 with identical decoded pixels", async () => {
    const rgb32 = await makeRawRgb(32, 24);
    const gray32 = await makeRawGray(32, 24);
    const rgb1 = await makeRawRgb(1, 1);
    const rgb700 = await makeRawRgb(700, 700);

    const baseline = new Uint8Array(
      await sharp(rgb32, { raw: { width: 32, height: 24, channels: 3 } })
        .jpeg({ quality: 85 })
        .toBuffer(),
    );
    const progressive = new Uint8Array(
      await sharp(rgb32, { raw: { width: 32, height: 24, channels: 3 } })
        .jpeg({ quality: 85, progressive: true })
        .toBuffer(),
    );
    const gray = new Uint8Array(
      await sharp(gray32, { raw: { width: 32, height: 24, channels: 1 } })
        .toColorspace("b-w")
        .jpeg({ quality: 85 })
        .toBuffer(),
    );
    const oneByOne = new Uint8Array(
      await sharp(rgb1, { raw: { width: 1, height: 1, channels: 3 } })
        .jpeg({ quality: 90 })
        .toBuffer(),
    );
    const large700 = new Uint8Array(
      await sharp(rgb700, { raw: { width: 700, height: 700, channels: 3 } })
        .jpeg({ quality: 80 })
        .toBuffer(),
    );

    // Inject DRI + RST0..RST7 markers inside a real baseline JPEG to test restart markers.
    const sosIndex = (() => {
      for (let i = 2; i < baseline.length - 1; i++) {
        if (baseline[i] === 0xff && baseline[i + 1] === 0xda) return i;
      }
      return -1;
    })();
    expect(sosIndex).toBeGreaterThan(2);
    const dri = makeSegment(0xdd, new Uint8Array([0x00, 0x04]));
    const withRestart = concatBytes([
      baseline.subarray(0, sosIndex),
      dri,
      baseline.subarray(sosIndex, baseline.length - 2),
      new Uint8Array([0xff, 0xd0, 0xff, 0xd1, 0xff, 0xd7]),
      baseline.subarray(baseline.length - 2),
    ]);

    const cases: Array<{ name: string; input: Uint8Array; w: number; h: number }> = [
      { name: "baseline", input: baseline, w: 32, h: 24 },
      { name: "progressive", input: progressive, w: 32, h: 24 },
      { name: "gray", input: gray, w: 32, h: 24 },
      { name: "1x1", input: oneByOne, w: 1, h: 1 },
      { name: "700x700", input: large700, w: 700, h: 700 },
    ];

    for (const c of cases) {
      const cleaned = cleanJpeg(c.input);
      expect(cleaned, c.name).not.toBeNull();
      expect(cleaned!.width, c.name).toBe(c.w);
      expect(cleaned!.height, c.name).toBe(c.h);

      const before = await sharp(c.input).raw().toBuffer();
      const after = await sharp(cleaned!.bytes).raw().toBuffer();
      expect(after.equals(before), `${c.name} pixels`).toBe(true);
    }

    // Restart marker case: check cleanJpeg preserves DRI and RST markers byte-for-byte.
    const cleanedRestart = cleanJpeg(withRestart);
    expect(cleanedRestart).not.toBeNull();
    expect(cleanedRestart!.width).toBe(32);
    expect(cleanedRestart!.height).toBe(24);
    expect(
      Buffer.from(cleanedRestart!.bytes).includes(
        Buffer.from([0xff, 0xdd, 0x00, 0x04, 0x00, 0x04]),
      ),
    ).toBe(true);
    expect(
      Buffer.from(cleanedRestart!.bytes).includes(
        Buffer.from([0xff, 0xd0, 0xff, 0xd1, 0xff, 0xd7]),
      ),
    ).toBe(true);
  });

  it("removes EXIF location, XMP, ICC profile, COM comment, and embedded EXIF preview", async () => {
    const raw = await makeRawRgb(24, 16);
    const base = new Uint8Array(
      await sharp(raw, { raw: { width: 24, height: 16, channels: 3 } })
        .jpeg({ quality: 85 })
        .toBuffer(),
    );
    const tinyPreview = new Uint8Array(
      await sharp(await makeRawRgb(4, 4), {
        raw: { width: 4, height: 4, channels: 3 },
      })
        .jpeg({ quality: 50 })
        .toBuffer(),
    );

    const exifPayload = concatBytes([
      Buffer.from("Exif\0\0SECRET_GPS_PLACE_42_99", "ascii"),
      tinyPreview,
    ]);
    const xmpPayload = Buffer.from(
      "http://ns.adobe.com/xap/1.0/\0<xmp>SECRET_XMP_TAG</xmp>",
      "ascii",
    );
    const iccPayload = Buffer.from("ICC_PROFILE\0\x01\x01SECRET_ICC_DATA", "ascii");
    const comPayload = Buffer.from("SECRET_COMMENT_HERE", "ascii");

    const dirty = injectBeforeEoi(
      injectAfterSoi(base, [
        makeSegment(0xe1, exifPayload),
        makeSegment(0xe1, xmpPayload),
        makeSegment(0xe2, iccPayload),
        makeSegment(0xfe, comPayload),
      ]),
      [makeSegment(0xfe, Buffer.from("TRAILING_COMMENT_BETWEEN_OR_END", "ascii"))],
    );

    const cleaned = cleanJpeg(dirty);
    expect(cleaned).not.toBeNull();
    expect(bytesContainAscii(cleaned!.bytes, "SECRET_GPS_PLACE_42_99")).toBe(false);
    expect(bytesContainAscii(cleaned!.bytes, "SECRET_XMP_TAG")).toBe(false);
    expect(bytesContainAscii(cleaned!.bytes, "SECRET_ICC_DATA")).toBe(false);
    expect(bytesContainAscii(cleaned!.bytes, "SECRET_COMMENT_HERE")).toBe(false);
    expect(
      bytesContainAscii(cleaned!.bytes, "TRAILING_COMMENT_BETWEEN_OR_END"),
    ).toBe(false);
    // Embedded preview SOI must not appear a second time.
    let soiCount = 0;
    for (let i = 0; i < cleaned!.bytes.length - 1; i++) {
      if (cleaned!.bytes[i] === 0xff && cleaned!.bytes[i + 1] === 0xd8) soiCount++;
    }
    expect(soiCount).toBe(1);
  });

  it("rewrites a valid 12-byte Adobe APP14 segment and removes an Adobe APP14 with extra bytes", async () => {
    const raw = await makeRawRgb(16, 16);
    const base = new Uint8Array(
      await sharp(raw, { raw: { width: 16, height: 16, channels: 3 } })
        .jpeg({ quality: 90 })
        .toBuffer(),
    );

    // Valid 12-byte Adobe APP14 with colorTransform=1 (YCbCr) and non-canonical flags.
    const validAdobe = makeSegment(
      0xee,
      new Uint8Array([
        0x41, 0x64, 0x6f, 0x62, 0x65, // "Adobe"
        0x12, 0x34, // non-canonical version
        0x56, 0x78, // non-canonical flags0
        0x9a, 0xbc, // non-canonical flags1
        0x01, // colorTransform = 1 (YCbCr)
      ]),
    );
    const withValidAdobe = injectAfterSoi(base, [validAdobe]);
    const cleanedValid = cleanJpeg(withValidAdobe);
    expect(cleanedValid).not.toBeNull();
    const expectedAdobe = new Uint8Array([
      0xff, 0xee, 0x00, 0x0e,
      0x41, 0x64, 0x6f, 0x62, 0x65,
      0x00, 0x64,
      0x00, 0x00,
      0x00, 0x00,
      0x01,
    ]);
    expect(
      Buffer.from(cleanedValid!.bytes).includes(Buffer.from(expectedAdobe)),
    ).toBe(true);

    // Adobe APP14 with extra bytes -> removed completely, pixels still match.
    const badAdobe = makeSegment(
      0xee,
      new Uint8Array([
        0x41, 0x64, 0x6f, 0x62, 0x65,
        0x00, 0x64, 0x00, 0x00, 0x00, 0x00, 0x01,
        0xde, 0xad, 0xbe, 0xef, // extra bytes
      ]),
    );
    const withBadAdobe = injectAfterSoi(base, [badAdobe]);
    const cleanedBad = cleanJpeg(withBadAdobe);
    expect(cleanedBad).not.toBeNull();
    expect(bytesContainAscii(cleanedBad!.bytes, "Adobe")).toBe(false);
    expect(
      Buffer.from(cleanedBad!.bytes).includes(
        Buffer.from([0xde, 0xad, 0xbe, 0xef]),
      ),
    ).toBe(false);

    const before = await sharp(base).raw().toBuffer();
    const after = await sharp(cleanedBad!.bytes).raw().toBuffer();
    expect(after.equals(before)).toBe(true);
  });

  it("refuses two pictures in one file, trailing bytes, PNG, WebP, empty, and all-FF", async () => {
    const raw = await makeRawRgb(8, 8);
    const jpeg = new Uint8Array(
      await sharp(raw, { raw: { width: 8, height: 8, channels: 3 } })
        .jpeg({ quality: 80 })
        .toBuffer(),
    );
    const png = new Uint8Array(
      await sharp(raw, { raw: { width: 8, height: 8, channels: 3 } })
        .png()
        .toBuffer(),
    );
    const webp = new Uint8Array(
      await sharp(raw, { raw: { width: 8, height: 8, channels: 3 } })
        .webp()
        .toBuffer(),
    );

    expect(cleanJpeg(concatBytes([jpeg, jpeg]))).toBeNull();
    expect(cleanJpeg(concatBytes([jpeg, new Uint8Array([0])]))).toBeNull();
    expect(cleanJpeg(concatBytes([jpeg, new Uint8Array([0xff])]))).toBeNull();
    expect(cleanJpeg(png)).toBeNull();
    expect(cleanJpeg(webp)).toBeNull();
    expect(cleanJpeg(new Uint8Array(0))).toBeNull();
    expect(cleanJpeg(new Uint8Array(1024).fill(0xff))).toBeNull();
  });

  it("returns null for every single-byte truncation of a valid JPEG", () => {
    const tiny = expectValidMinimalJpeg(2, 2);
    // Sanity check that the untruncated version is accepted.
    expect(cleanJpeg(tiny)).not.toBeNull();

    for (let len = 0; len < tiny.length; len++) {
      expect(cleanJpeg(tiny.subarray(0, len)), `cut at ${len}`).toBeNull();
    }
  });

  it("handles 20,000 random mutations without throwing, growing over +16 bytes, or losing idempotence", () => {
    const base = expectValidMinimalJpeg(4, 3);
    const rand = mulberry32(0x12345678);

    for (let i = 0; i < 20_000; i++) {
      const mutated = base.slice();
      const flips = 1 + Math.floor(rand() * 4);
      for (let f = 0; f < flips; f++) {
        const idx = Math.floor(rand() * mutated.length);
        mutated[idx] = Math.floor(rand() * 256);
      }
      const res = cleanJpeg(mutated);
      if (res === null) continue;

      expect(res.bytes.length).toBeLessThanOrEqual(mutated.length + 16);
      const twice = cleanJpeg(res.bytes);
      expect(twice).not.toBeNull();
      expect(twice!.width).toBe(res.width);
      expect(twice!.height).toBe(res.height);
      expect(Buffer.from(twice!.bytes).equals(Buffer.from(res.bytes))).toBe(true);
    }
  });

  it("runs in under 50 ms on 400,000-byte adversarial inputs", () => {
    const size = 400_000;
    const allFf = new Uint8Array(size).fill(0xff);

    const allFf00 = new Uint8Array(size);
    for (let i = 0; i < size; i += 2) {
      allFf00[i] = 0xff;
      allFf00[i + 1] = 0x00;
    }

    // SOI + thousands of tiny COM segments + EOI-less tail
    const tinyParts: Uint8Array[] = [new Uint8Array([0xff, 0xd8])];
    const tinyCom = new Uint8Array([0xff, 0xfe, 0x00, 0x02]);
    const count = Math.floor((size - 4) / tinyCom.length);
    for (let i = 0; i < count; i++) tinyParts.push(tinyCom);
    const manyTiny = concatBytes(tinyParts);

    // Also SOI + SOF + SOS + ~200,000 FF 00 pairs + EOI
    const header = expectValidMinimalJpeg(1, 1);
    const scanFf00 = concatBytes([
      header.subarray(0, header.length - 2),
      allFf00,
      new Uint8Array([0xff, 0xd9]),
    ]);

    for (const [label, buf] of [
      ["all FF", allFf],
      ["all FF 00", allFf00],
      ["many tiny segments", manyTiny],
      ["scan FF 00", scanFf00],
    ] as const) {
      const start = performance.now();
      cleanJpeg(buf);
      const elapsed = performance.now() - start;
      expect(elapsed, `${label} took ${elapsed.toFixed(1)} ms`).toBeLessThan(50);
    }
  });

  it("refuses malformed headers, invalid SOF values, missing data/EOI, unknown markers, and strips fill bytes and inter-scan metadata", () => {
    const soi = new Uint8Array([0xff, 0xd8]);
    const eoi = new Uint8Array([0xff, 0xd9]);
    const sof3 = (w: number, h: number, precision = 8, components = 3, marker = 0xc0) => {
      const payload = new Uint8Array(6 + 3 * components);
      payload[0] = precision;
      payload[1] = (h >> 8) & 0xff;
      payload[2] = h & 0xff;
      payload[3] = (w >> 8) & 0xff;
      payload[4] = w & 0xff;
      payload[5] = components;
      return makeSegment(marker, payload);
    };
    const sos = (components = 3) =>
      makeSegment(0xda, new Uint8Array([components, ...[1, 0, 2, 0, 3, 0].slice(0, components * 2), 0, 63, 0]));
    const data = new Uint8Array([0xaa, 0xbb]);

    // Segment length < 2 or past end
    expect(cleanJpeg(concatBytes([soi, new Uint8Array([0xff, 0xdb, 0x00, 0x01]), eoi]))).toBeNull();
    expect(cleanJpeg(concatBytes([soi, new Uint8Array([0xff, 0xdb, 0x00, 0x00]), eoi]))).toBeNull();
    expect(cleanJpeg(concatBytes([soi, new Uint8Array([0xff, 0xdb, 0x00, 0x10, 0x01]), eoi]))).toBeNull();

    // A second file must not be smuggled through as a coding table.
    for (const marker of [0xdb, 0xc4]) {
      for (const invalid of [new Uint8Array(), expectValidMinimalJpeg(1, 1)]) {
        expect(cleanJpeg(concatBytes([soi, makeSegment(marker, invalid), sof3(2, 2), sos(), data, eoi]))).toBeNull();
      }
    }

    // No SOF, two SOFs, other SOF kind (SOF1)
    expect(cleanJpeg(concatBytes([soi, sos(), data, eoi]))).toBeNull();
    expect(cleanJpeg(concatBytes([soi, sof3(2, 2), sof3(2, 2), sos(), data, eoi]))).toBeNull();
    expect(cleanJpeg(concatBytes([soi, sof3(2, 2, 8, 3, 0xc1), sos(), data, eoi]))).toBeNull();

    // 0 width / 0 height / non-8-bit / 4 components
    expect(cleanJpeg(concatBytes([soi, sof3(0, 2), sos(), data, eoi]))).toBeNull();
    expect(cleanJpeg(concatBytes([soi, sof3(2, 0), sos(), data, eoi]))).toBeNull();
    expect(cleanJpeg(concatBytes([soi, sof3(2, 2, 12, 3), sos(), data, eoi]))).toBeNull();
    expect(cleanJpeg(concatBytes([soi, sof3(2, 2, 8, 4), sos(4), data, eoi]))).toBeNull();

    // SOS before SOF
    expect(cleanJpeg(concatBytes([soi, sos(), data, sof3(2, 2), eoi]))).toBeNull();

    expect(cleanJpeg(concatBytes([soi, sof3(2, 2), sos(), new Uint8Array([0xff, 0xd0]), eoi]))).toBeNull();
    expect(cleanJpeg(concatBytes([soi, sof3(2, 2), makeSegment(0xda, new Uint8Array()), data, eoi]))).toBeNull();
    expect(cleanJpeg(concatBytes([soi, sof3(2, 2), makeSegment(0xdd, data.slice(1)), sos(), data, eoi]))).toBeNull();
    // No picture data / no EOI
    expect(cleanJpeg(concatBytes([soi, sof3(2, 2), sos(), eoi]))).toBeNull();
    expect(cleanJpeg(concatBytes([soi, sof3(2, 2), sos(), data]))).toBeNull();

    // Unknown marker
    expect(cleanJpeg(concatBytes([soi, sof3(2, 2), makeSegment(0xdc, new Uint8Array([0, 2])), sos(), data, eoi]))).toBeNull();

    // Fill bytes before markers and COM/APP between two scans are stripped
    const withFillAndInterScan = concatBytes([
      soi,
      new Uint8Array([0xff, 0xff]),
      sof3(2, 2),
      new Uint8Array([0xff, 0xff]),
      sos(),
      data,
      new Uint8Array([0xff, 0xff]),
      makeSegment(0xfe, Buffer.from("BETWEEN_SCANS_SECRET", "ascii")),
      makeSegment(0xe1, Buffer.from("APP1_BETWEEN_SCANS", "ascii")),
      sos(),
      data,
      new Uint8Array([0xff, 0xff]),
      eoi,
    ]);
    const cleaned = cleanJpeg(withFillAndInterScan);
    expect(cleaned).not.toBeNull();
    expect(bytesContainAscii(cleaned!.bytes, "BETWEEN_SCANS_SECRET")).toBe(false);
    expect(bytesContainAscii(cleaned!.bytes, "APP1_BETWEEN_SCANS")).toBe(false);
    expect(Buffer.from(cleaned!.bytes).includes(Buffer.from([0xff, 0xff]))).toBe(false);
  });
});
