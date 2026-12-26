// The grease pencil. Every line in the sketch, on paper and on the photo, is made here.
(() => {
  "use strict";

  const PINK = "#F6B9C8";
  const RUBBED = "#E58BA4";
  const GREEN = "#12332D";
  const WHITE = "#FFFFFF";
  const FLOOR = "#0D211D";

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const mix = (a, b, k) => a + (b - a) * k;

  /** A repeatable random number from -1 to 1. */
  function hash(i, seed) {
    let n = Math.imul(i | 0, 374761393) + Math.imul(seed | 0, 668265263);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 2147483648 - 1;
  }

  // Lines ask for thousands of these in every frame, so they are looked up.
  const RANDOM = Float32Array.from({ length: 4096 }, (_, i) => hash(i, 1));

  /** Smooth noise along a line, from -1 to 1. */
  function noise(x, seed) {
    const i = Math.floor(x);
    const f = x - i;
    const at = i + seed * 211;
    const a = RANDOM[at & 4095];
    return a + (RANDOM[(at + 1) & 4095] - a) * f * f * (3 - 2 * f);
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
        for (let s = 1; s <= 16; s++) {
          const t = s / 16;
          const u = 1 - t;
          const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, e = t * t * t;
          points.push([
            a * x0 + b * n[i] + c * n[i + 2] + e * n[i + 4],
            a * y0 + b * n[i + 1] + c * n[i + 3] + e * n[i + 5],
          ]);
        }
      }
    }
    return points;
  }

  function lengthOf(points) {
    let sum = 0;
    for (let i = 1; i < points.length; i++) {
      sum += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    }
    return sum;
  }

  /** The same line with points at equal distances. */
  function even(points, step) {
    const out = [points[0]];
    let left = step;
    for (let i = 1; i < points.length; i++) {
      let [x0, y0] = points[i - 1];
      const [x1, y1] = points[i];
      let d = Math.hypot(x1 - x0, y1 - y0);
      while (d >= left) {
        const k = left / d;
        x0 = mix(x0, x1, k);
        y0 = mix(y0, y1, k);
        out.push([x0, y0]);
        d -= left;
        left = step;
      }
      left -= d;
    }
    const last = points[points.length - 1];
    const end = out[out.length - 1];
    if (Math.hypot(last[0] - end[0], last[1] - end[1]) > step * 0.3) out.push(last);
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

  const tiles = new Map();

  /** Wax only catches on the high spots of the surface. This is that surface, in one colour. */
  function wax(ctx, color, dpr, cover = 0.3) {
    const key = `${color} ${dpr} ${cover}`;
    if (!tiles.has(key)) {
      const size = 192;
      const tile = document.createElement("canvas");
      tile.width = tile.height = size;
      const t = tile.getContext("2d");
      const image = t.createImageData(size, size);
      const rgb = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
      // The lattice wraps at the edge of the tile, so no seam shows.
      const layer = (x, y, cells, seed) => {
        const gx = (x / size) * cells, gy = (y / size) * cells;
        const ix = Math.floor(gx), iy = Math.floor(gy);
        const fx = gx - ix, fy = gy - iy;
        const at = (a, b) => hash((a % cells) * 911 + (b % cells), seed);
        return mix(mix(at(ix, iy), at(ix + 1, iy), fx), mix(at(ix, iy + 1), at(ix + 1, iy + 1), fx), fy);
      };
      const fine = Math.round(size / (1.1 * dpr));
      const broad = Math.round(size / (3.4 * dpr));
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const tooth = 0.5 + 0.34 * layer(x, y, fine, 3) + 0.3 * layer(x, y, broad, 8);
          const i = (y * size + x) * 4;
          image.data[i] = rgb[0];
          image.data[i + 1] = rgb[1];
          image.data[i + 2] = rgb[2];
          image.data[i + 3] = 255 * clamp((tooth - cover + 0.09) / 0.14, 0, 1);
        }
      }
      t.putImageData(image, 0, 0);
      const pattern = ctx.createPattern(tile, "repeat");
      pattern.setTransform(new DOMMatrix([1 / dpr, 0, 0, 1 / dpr, 0, 0]));
      tiles.set(key, pattern);
    }
    return tiles.get(key);
  }

  /**
   * One pencil stroke along the points.
   * w: width. seed: which hand-made version. wobble: how far the hand strays.
   * from, to: the part of the line that is drawn, 0 to 1.
   */
  function stroke(ctx, points, { w, fill, seed = 1, wobble = 0.8, from = 0, to = 1 }) {
    if (to <= from || points.length < 2) return;
    const step = clamp(w * 0.2, 0.7, 1.7);
    const p = even(points, step);
    const first = Math.floor(from * (p.length - 1));
    const last = Math.ceil(to * (p.length - 1));
    if (last - first < 1) return;
    const left = [];
    const right = [];
    const long = (last - first) * step;
    for (let i = first; i <= last; i++) {
      const s = i * step;
      const a = p[Math.max(0, i - 3)];
      const b = p[Math.min(p.length - 1, i + 3)];
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const nx = -(b[1] - a[1]) / d;
      const ny = (b[0] - a[0]) / d;
      const x = p[i][0] + noise(s / 30, seed) * wobble;
      const y = p[i][1] + noise(s / 30, seed + 40) * wobble;
      const end = Math.min((i - first) * step, long - (i - first) * step) / (w / 2);
      const round = end >= 1 ? 1 : Math.sqrt(1 - (1 - Math.max(0.06, end)) ** 2);
      const half = (w / 2) * (0.9 + 0.16 * noise(s / 19, seed + 7)) * round;
      const l = half + w * 0.05 * noise(s / 2.3, seed + 11);
      const r = half + w * 0.05 * noise(s / 2.3, seed + 23);
      left.push([x + nx * l, y + ny * l]);
      right.push([x - nx * r, y - ny * r]);
    }
    ctx.beginPath();
    ctx.moveTo(left[0][0], left[0][1]);
    for (const q of left) ctx.lineTo(q[0], q[1]);
    for (let i = right.length - 1; i >= 0; i--) ctx.lineTo(right[i][0], right[i][1]);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  }

  /** A solid mark, such as an eye: an oval pressed on by hand. */
  function dot(ctx, x, y, rx, ry, fill, seed) {
    ctx.beginPath();
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * Math.PI * 2;
      const r = 1 + 0.07 * noise(i / 5, seed) * Math.sin(a / 2);
      ctx.lineTo(x + Math.cos(a) * rx * r, y + Math.sin(a) * ry * r);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  }

  /**
   * A patch coloured in by hand with a few long strokes, back and forth.
   * There is solid colour under the strokes, so words on it are always readable.
   */
  function patch(ctx, x, y, w, h, { color, dpr, seed = 1, to = 1 }) {
    const rows = Math.max(3, Math.round(h / 13));
    const gap = h / rows;
    const thick = gap * 1.35;
    const line = [];
    for (let i = 0; i < rows; i++) {
      const middle = y + gap * (i + 0.5);
      const left = [x + thick / 2 + 5 + 6 * hash(i, seed + 3), middle + 2];
      const right = [x + w - thick / 2 - 5 + 6 * hash(i, seed + 4), middle - 2];
      const bend = [x + w * 0.5, middle + 1.6 * hash(i, seed + 5)];
      line.push(...(i % 2 ? [right, bend, left] : [left, bend, right]));
    }
    if (to >= 1) {
      ctx.beginPath();
      ctx.rect(x + 20, y + thick * 0.45, w - 40, h - thick * 0.9);
      ctx.fillStyle = color;
      ctx.fill();
    }
    stroke(ctx, line, { w: thick, fill: wax(ctx, color, dpr, 0.2), seed, wobble: 1, to });
  }

  // Numbers, written with single strokes in a box 100 high.
  const GLYPHS = {
    0: { wide: 62, lines: ["M36 6 C12 4 5 32 6 56 C7 82 17 95 32 95 C50 95 58 74 57 47 C56 22 46 5 28 9"] },
    1: { wide: 36, lines: ["M7 27 C16 21 23 14 28 5 C27 34 26 64 27 96"] },
    2: { wide: 60, lines: ["M8 27 C11 11 22 5 33 6 C50 7 56 19 52 33 C47 53 23 73 7 92 C22 88 40 93 57 89"] },
    3: { wide: 58, lines: ["M10 13 C22 3 49 2 49 23 C49 39 35 46 24 47 C42 45 55 54 53 72 C51 95 21 100 6 84"] },
    4: { wide: 60, lines: ["M36 5 C29 28 18 48 5 65 C22 67 42 64 57 62", "M42 38 C41 58 40 78 40 97"] },
    5: { wide: 58, lines: ["M51 7 C39 10 27 10 16 8 C14 21 12 32 11 44 C24 35 54 36 54 64 C54 94 22 101 5 85"] },
    6: { wide: 58, lines: ["M46 6 C24 15 6 42 7 68 C8 90 22 96 32 95 C48 94 55 82 54 69 C52 47 21 47 9 69"] },
    7: { wide: 56, lines: ["M6 10 C22 13 38 11 53 7 C42 33 28 62 23 96"] },
    8: { wide: 58, lines: ["M47 17 C38 1 13 6 14 25 C15 43 52 48 53 72 C54 99 8 100 7 74 C6 52 45 43 48 20"] },
    9: { wide: 58, lines: ["M50 28 C44 5 10 6 9 32 C8 56 43 56 50 29 C52 54 48 79 36 97"] },
    $: { wide: 58, lines: ["M49 24 C41 11 12 10 11 29 C10 49 53 45 53 69 C53 93 17 94 6 78", "M32 -4 C31 32 29 70 28 106"] },
    t: { wide: 38, lines: ["M20 28 C18 50 14 84 21 92 C26 97 33 93 36 88", "M5 47 C15 47 25 45 35 43"] },
    o: { wide: 44, lines: ["M25 48 C11 46 5 62 6 74 C7 88 15 94 23 93 C35 92 41 81 39 67 C37 54 30 48 20 51"] },
    " ": { wide: 26, lines: [] },
  };

  /** Lays out a price such as "$180 to $240" around x = 0, with its top at y = 0. */
  function lettering(text, height, room) {
    const gap = 9;
    const glyphs = [...text].map((c) => GLYPHS[c]);
    const wide = glyphs.reduce((sum, g) => sum + g.wide + gap, -gap);
    const k = Math.min(height / 100, room / wide);
    let x = -(wide * k) / 2;
    const lines = [];
    glyphs.forEach((g, i) => {
      const tilt = hash(i, 5) * 3;
      for (const d of g.lines) {
        lines.push(trace(d).map(([px, py]) => [x + px * k, (py + tilt) * k]));
      }
      x += (g.wide + gap) * k;
    });
    const lengths = lines.map(lengthOf);
    return { lines, lengths, total: lengths.reduce((a, b) => a + b, 0), k, wide: wide * k, high: 100 * k };
  }

  /** Writes the lettering up to the given part, 0 to 1. Returns where the pencil is. */
  function write(ctx, letters, { fill, w, seed, to = 1 }) {
    let left = to * letters.total;
    let tip = letters.lines[0][0];
    letters.lines.forEach((line, i) => {
      if (left <= 0) return;
      const part = Math.min(1, left / letters.lengths[i]);
      stroke(ctx, line, { w, fill, seed: seed + i * 13, wobble: 0.5, to: part });
      tip = line[Math.floor(part * (line.length - 1))];
      left -= letters.lengths[i];
    });
    return tip;
  }

  window.Pencil = {
    PINK, RUBBED, GREEN, WHITE, FLOOR,
    clamp, mix, hash, noise, trace, soften, even, lengthOf, wax, stroke, dot, patch, lettering, write,
  };
})();
