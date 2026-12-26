const SOI = 0xd8;
const EOI = 0xd9;
const SOF0 = 0xc0;
const SOF2 = 0xc2;
const DHT = 0xc4;
const DQT = 0xdb;
const DRI = 0xdd;
const SOS = 0xda;
const APP0 = 0xe0;
const APP14 = 0xee;
const APP15 = 0xef;
const COM = 0xfe;

const RST0 = 0xd0;
const RST7 = 0xd7;

// Fixed header for a rewritten 12-byte Adobe APP14 segment (16 bytes total).
const ADOBE_FIXED_PREFIX = new Uint8Array([
  0xff, 0xee, 0x00, 0x0e,
  0x41, 0x64, 0x6f, 0x62, 0x65, // "Adobe"
  0x00, 0x64, // DCTEncodeVersion = 100
  0x00, 0x00, // flags0 = 0
  0x00, 0x00, // flags1 = 0
]);

function isAdobeApp14(file: Uint8Array, payloadStart: number, payloadLen: number): boolean {
  if (payloadLen !== 12) return false;
  return (
    file[payloadStart] === 0x41 && // A
    file[payloadStart + 1] === 0x64 && // d
    file[payloadStart + 2] === 0x6f && // o
    file[payloadStart + 3] === 0x62 && // b
    file[payloadStart + 4] === 0x65 // e
  );
}

// Each coding segment contains one or more complete tables, with no padding.
function validTables(file: Uint8Array, marker: number, start: number, end: number) {
  if (start === end) return false;
  let pos = start;
  while (pos < end) {
    const header = file[pos++]!;
    if ((header & 15) > 3 || header >> 4 > 1) return false;
    if (marker === DQT) {
      pos += header >> 4 ? 128 : 64;
    } else {
      // A Huffman table lists the symbol count at each code length, then the symbols.
      if (pos + 16 > end) return false;
      let symbols = 0;
      for (let i = 0; i < 16; i++) symbols += file[pos++]!;
      if (!symbols || symbols > 256) return false;
      pos += symbols;
    }
  }
  return pos === end;
}

/** The same picture without anything hidden in the file, and its real size. Null when it is not exactly one ordinary JPEG. */
export function cleanJpeg(
  file: Uint8Array,
): { bytes: Uint8Array; width: number; height: number } | null {
  const len = file.length;
  if (len < 4 || file[0] !== 0xff || file[1] !== SOI) {
    return null;
  }

  // Output is never longer than input: kept bytes are copied 1:1, stripped
  // segments and fill bytes are dropped, and a kept Adobe APP14 is rewritten
  // to the exact same 16 bytes.
  const out = new Uint8Array(len);
  let outPos = 0;
  out[outPos++] = 0xff;
  out[outPos++] = SOI;

  let pos = 2;
  let frameComponents = 0;
  let hasPictureData = false;
  let width = 0;
  let height = 0;

  while (pos < len) {
    if (file[pos] !== 0xff) {
      return null;
    }

    // Skip any extra 0xFF fill bytes before the marker.
    let markerPos = pos + 1;
    while (markerPos < len && file[markerPos] === 0xff) {
      markerPos++;
    }
    if (markerPos >= len) {
      return null;
    }

    const marker = file[markerPos];
    if (marker === undefined) {
      return null;
    }

    if (marker === EOI) {
      // Nothing at all is allowed after the first EOI.
      if (markerPos + 1 !== len) {
        return null;
      }
      if (!frameComponents || !hasPictureData) {
        return null;
      }
      out[outPos++] = 0xff;
      out[outPos++] = EOI;
      return {
        bytes: out.slice(0, outPos),
        width,
        height,
      };
    }

    // All remaining allowed markers carry a 2-byte big-endian length field.
    if (markerPos + 3 > len) {
      return null;
    }
    const lenHi = file[markerPos + 1];
    const lenLo = file[markerPos + 2];
    if (lenHi === undefined || lenLo === undefined) {
      return null;
    }
    const segLen = (lenHi << 8) | lenLo;
    if (segLen < 2) {
      return null;
    }
    const segEnd = markerPos + 1 + segLen;
    if (segEnd > len) {
      return null;
    }
    const payloadStart = markerPos + 3;
    const payloadLen = segLen - 2;

    if (marker >= APP0 && marker <= APP15) {
      if (marker === APP14 && isAdobeApp14(file, payloadStart, payloadLen)) {
        const colorTransform = file[payloadStart + 11];
        if (colorTransform === 0 || colorTransform === 1 || colorTransform === 2) {
          out.set(ADOBE_FIXED_PREFIX, outPos);
          outPos += ADOBE_FIXED_PREFIX.length;
          out[outPos++] = colorTransform;
        }
      }
      pos = segEnd;
      continue;
    }

    if (marker === COM) {
      pos = segEnd;
      continue;
    }

    if ((marker === DQT || marker === DHT) && !validTables(file, marker, payloadStart, segEnd)) return null;
    if (marker === DRI && payloadLen !== 2) return null;
    if (marker === DQT || marker === DHT || marker === DRI) {
      out[outPos++] = 0xff;
      out[outPos++] = marker;
      for (let k = markerPos + 1; k < segEnd; k++) {
        out[outPos++] = file[k] ?? 0;
      }
      pos = segEnd;
      continue;
    }

    if (marker === SOF0 || marker === SOF2) {
      if (frameComponents) {
        return null;
      }
      if (payloadLen < 6) {
        return null;
      }
      const precision = file[payloadStart];
      const hHi = file[payloadStart + 1];
      const hLo = file[payloadStart + 2];
      const wHi = file[payloadStart + 3];
      const wLo = file[payloadStart + 4];
      const components = file[payloadStart + 5];
      if (
        precision !== 8 ||
        hHi === undefined ||
        hLo === undefined ||
        wHi === undefined ||
        wLo === undefined ||
        (components !== 1 && components !== 3)
      ) {
        return null;
      }
      const h = (hHi << 8) | hLo;
      const w = (wHi << 8) | wLo;
      if (w === 0 || h === 0) {
        return null;
      }
      if (payloadLen !== 6 + 3 * components) {
        return null;
      }
      frameComponents = components;
      width = w;
      height = h;

      out[outPos++] = 0xff;
      out[outPos++] = marker;
      for (let k = markerPos + 1; k < segEnd; k++) {
        out[outPos++] = file[k] ?? 0;
      }
      pos = segEnd;
      continue;
    }

    if (marker === SOS) {
      const count = payloadLen ? file[payloadStart] : undefined;
      if (!count || count > frameComponents || payloadLen !== 4 + 2 * count) {
        return null;
      }
      out[outPos++] = 0xff;
      out[outPos++] = SOS;
      for (let k = markerPos + 1; k < segEnd; k++) {
        out[outPos++] = file[k] ?? 0;
      }

      // Scan entropy-coded picture data until the next real marker.
      let i = segEnd;
      let scanBytes = 0;
      let foundNextMarker = false;
      while (i < len) {
        const b = file[i];
        if (b === undefined) {
          return null;
        }
        if (b !== 0xff) {
          out[outPos++] = b;
          scanBytes++;
          i++;
          continue;
        }

        // Handle 0xFF inside entropy-coded data.
        let j = i + 1;
        while (j < len && file[j] === 0xff) {
          j++;
        }
        if (j >= len) {
          return null;
        }
        const next = file[j];
        if (next === undefined) {
          return null;
        }
        if (next === 0x00) {
          // Stuffed 0xFF 0x00 belongs to the scan data. Fill bytes before 0x00 are invalid.
          if (j !== i + 1) {
            return null;
          }
          out[outPos++] = 0xff;
          out[outPos++] = 0x00;
          i = j + 1;
          continue;
        }
        if (next >= RST0 && next <= RST7) {
          // Restart marker belongs to the scan data; any extra 0xFF fill bytes before it are dropped.
          out[outPos++] = 0xff;
          out[outPos++] = next;
          i = j + 1;
          continue;
        }

        // Any other byte after 0xFF is the next marker.
        if (!scanBytes) return null;
        hasPictureData = true;
        pos = j - 1;
        foundNextMarker = true;
        break;
      }

      if (!foundNextMarker) {
        return null;
      }
      continue;
    }

    // Any marker not explicitly allowed above is refused.
    return null;
  }

  return null;
}
