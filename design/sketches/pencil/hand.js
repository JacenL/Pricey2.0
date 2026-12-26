// The hand: numbers, lines and how unsteady they are. It only makes points. paint.js turns them into pencil.
(() => {
  "use strict";

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const mix = (a, b, k) => a + (b - a) * k;

  /** A repeatable random number from -1 to 1. */
  function hash(i, seed) {
    let n = Math.imul(i | 0, 374761393) + Math.imul(seed | 0, 668265263);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 2147483648 - 1;
  }

  /** Smooth noise along a line, from -1 to 1. */
  function noise(x, seed) {
    const i = Math.floor(x);
    const f = x - i;
    const a = hash(i, seed);
    return a + (hash(i + 1, seed) - a) * f * f * (3 - 2 * f);
  }

  /** Turns "M0 0 C1 2 3 4 5 6 L7 8" into points. Knows M, L and C only. */
  function trace(d) {
    const points = [];
    for (const [, command, rest] of d.matchAll(/([MLC])([^MLC]*)/g)) {
      const n = rest.trim().split(/[\s,]+/).map(Number);
      if (command !== "C") {
        for (let i = 0; i < n.length; i += 2) points.push([n[i], n[i + 1]]);
        continue;
      }
      for (let i = 0; i < n.length; i += 6) {
        const [x0, y0] = points[points.length - 1];
        for (let s = 1; s <= 18; s++) {
          const t = s / 18;
          const u = 1 - t;
          const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, e = t * t * t;
          points.push([a * x0 + b * n[i] + c * n[i + 2] + e * n[i + 4], a * y0 + b * n[i + 1] + c * n[i + 3] + e * n[i + 5]]);
        }
      }
    }
    return points;
  }

  function lengthOf(points) {
    let sum = 0;
    for (let i = 1; i < points.length; i++) sum += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    return sum;
  }

  /** The same line in equal steps. */
  function even(points, step) {
    const long = lengthOf(points);
    const count = Math.max(1, Math.round(long / step));
    const each = long / count;
    const out = [points[0]];
    let left = each;
    for (let i = 1; i < points.length; i++) {
      let [x0, y0] = points[i - 1];
      const [x1, y1] = points[i];
      let d = Math.hypot(x1 - x0, y1 - y0);
      while (d >= left && out.length < count) {
        const k = left / d;
        x0 = mix(x0, x1, k);
        y0 = mix(y0, y1, k);
        out.push([x0, y0]);
        d -= left;
        left = each;
      }
      left -= d;
    }
    out.push(points[points.length - 1]);
    return out;
  }

  /** Rounds the corners of a closed shape. */
  function soften(points, times) {
    let p = points;
    for (let n = 0; n < times; n++) {
      const q = [];
      for (let i = 0; i < p.length; i++) {
        const a = p[i];
        const b = p[(i + 1) % p.length];
        q.push([mix(a[0], b[0], 0.25), mix(a[1], b[1], 0.25)], [mix(a[0], b[0], 0.75), mix(a[1], b[1], 0.75)]);
      }
      p = q;
    }
    return p;
  }

  // The numbers, in a box 100 high. Each line is one stroke of the hand, drawn along its middle.
  // Sharp corners are where the pencil is lifted and set down again.
  const GLYPHS = {
    0: { wide: 64, lines: ["M33 7 C15 7 7 28 7 50 C7 73 15 93 32 93 C49 93 57 73 57 50 C57 28 50 8 34 7"] },
    1: { wide: 38, lines: ["M7 26 C15 21 22 15 27 7", "M27 7 C27 34 27 64 27 93"] },
    2: { wide: 64, lines: ["M9 28 C10 14 20 7 32 7 C46 7 55 16 55 30 C55 52 25 70 9 92", "M9 92 C24 91 42 92 58 91"] },
    3: { wide: 64, lines: ["M10 20 C14 11 22 7 32 7 C45 7 53 15 53 27 C53 40 43 47 27 47", "M27 47 C46 47 57 55 57 69 C57 84 46 93 31 93 C20 93 12 88 7 78"] },
    4: { wide: 68, lines: ["M45 7 C35 28 21 48 6 66", "M6 67 C24 67 44 67 63 66", "M46 7 C46 36 46 66 46 93"] },
    5: { wide: 64, lines: ["M17 8 C15 20 14 32 12 45 C19 39 26 36 33 36 C48 36 57 47 57 63 C57 81 46 93 30 93 C20 93 12 88 7 80", "M17 8 C28 9 41 8 53 8"] },
    6: { wide: 64, lines: ["M47 8 C25 21 8 42 8 65 C8 82 18 93 33 93 C48 93 57 82 57 67 C57 52 47 42 34 42 C22 42 12 50 8 63"] },
    7: { wide: 60, lines: ["M6 8 C22 9 40 8 56 8", "M56 8 C44 34 32 62 25 93"] },
    8: { wide: 66, lines: ["M51 18 C46 10 40 7 33 7 C21 7 12 14 12 26 C12 49 59 45 59 71 C59 85 48 93 33 93 C18 93 7 85 7 71 C7 47 54 47 54 26 C54 22 53 20 51 18"] },
    9: { wide: 64, lines: ["M56 36 C53 50 43 58 31 58 C17 58 8 48 8 33 C8 17 18 7 32 7 C48 7 57 18 57 36 C57 60 43 80 21 93"] },
    $: { wide: 62, lines: ["M54 27 C51 15 43 10 32 10 C19 10 9 17 9 29 C9 42 21 46 32 49 C45 53 56 59 56 72 C56 84 46 91 32 91 C19 91 10 85 6 73", "M32 -4 C32 32 32 68 31 104"] },
    ",": { wide: 16, lines: ["M10 86 C11 95 9 102 4 108"] },
    t: { wide: 40, lines: ["M18 28 C18 45 17 62 17 78 C17 89 24 94 35 90", "M4 48 C14 48 24 48 34 47"] },
    o: { wide: 54, lines: ["M28 47 C14 46 7 57 7 70 C7 84 14 93 26 93 C39 93 46 83 46 69 C46 56 40 47 29 47"] },
    " ": { wide: 20, lines: [] },
  };
  const GAP = 12;

  const wideOf = (text) => [...text].reduce((sum, c) => sum + GLYPHS[c].wide + GAP, -GAP);

  /**
   * Lays out a price from x, with the top of its numbers at y.
   * It is as high as it may be and as wide as there is room.
   */
  function lettering(text, x, y, high, room, seed = 1) {
    const k = Math.min(high / 100, room / wideOf(text));
    const lines = [];
    let at = x;
    [...text].forEach((c, i) => {
      const glyph = GLYPHS[c];
      const turn = hash(i, seed + 5) * 0.022;
      const drop = hash(i, seed + 9) * 1.3;
      for (const d of glyph.lines) {
        lines.push(trace(d).map(([px, py]) => {
          const cx = px - glyph.wide / 2;
          const cy = py - 50;
          return [at + (glyph.wide / 2 + cx - cy * turn) * k, y + (50 + cy + cx * turn + drop) * k];
        }));
      }
      at += (glyph.wide + GAP) * k;
    });
    return { lines, k, wide: wideOf(text) * k, high: 100 * k };
  }

  /** One turn of the pencil around some words. It starts high on the left and overshoots. */
  function ring(x, y, w, h, seed = 1) {
    const points = [];
    const start = -2.4 + hash(seed, 3) * 0.25;
    for (let i = 0; i <= 70; i++) {
      const a = start + (i / 60) * Math.PI * 2;
      const grow = 0.93 + 0.09 * (i / 60) + 0.02 * noise(i / 14, seed);
      // Between an oval and a box, as people circle words.
      const c = Math.cos(a), s = Math.sin(a);
      const square = 1 / Math.pow(Math.pow(Math.abs(c), 2.7) + Math.pow(Math.abs(s), 2.7), 1 / 2.7);
      points.push([x + c * square * (w / 2) * grow, y + s * square * (h / 2) * grow - c * 1.6]);
    }
    return points;
  }

  /** A line under words. */
  function under(x, y, w, seed = 1) {
    const s = hash(seed, 8);
    return trace(`M${x - 1} ${y + 1 + s} C${x + w * 0.3} ${y - 1.2 - s} ${x + w * 0.7} ${y - 0.4 + s} ${x + w + 3} ${y - 0.6}`);
  }

  window.Hand = { clamp, mix, hash, noise, trace, even, lengthOf, soften, lettering, ring, under };
})();
