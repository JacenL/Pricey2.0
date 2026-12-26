// The pencil. It turns words, prices and lines into a print: a picture that holds, for every spot,
// how hard the pencil pressed (red), how early it got there (green) and which pencil it was (blue).
// The paper shader reads it, so writing costs nothing while it happens, and a theme only changes colours.
(() => {
  "use strict";

  const SPAN = 2.4; // Seconds of writing that fit into the green part.
  const FONT = '"Klee One"';

  function randomFrom(seed) {
    let a = seed | 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // ---- numbers, one stroke each, in a box 100 high ----
  const GLYPHS = {
    0: [63, "M34 0 C14 0 3 21 3 50 C3 79 14 100 31.5 100 C49 100 60 79 60 50 C60 21 50 0 31 0"],
    1: [27, "M2 19 C11 15 18 8 22 0 L22 100"],
    2: [61, "M4 27 C4 11 15 0 31 0 C47 0 57 11 57 27 C57 42 47 53 36 64 L3 100 L60 100"],
    3: [61, "M5 20 C9 7 18 0 31 0 C46 0 56 9 56 24 C56 38 46 47 29 47 C48 47 59 57 59 73 C59 89 47 100 31 100 C16 100 6 92 2 79"],
    4: [66, "M43 0 L3 70 L64 70", "M48 40 L48 100"],
    5: [61, "M54 0 L14 0 L9 45 C15 39 23 36 32 36 C49 36 59 49 59 67 C59 87 47 100 30 100 C16 100 6 92 2 79"],
    6: [62, "M48 1 C24 14 3 42 3 69 C3 88 14 100 31 100 C48 100 59 88 59 70 C59 53 48 42 32 42 C18 42 8 50 4 62"],
    7: [57, "M2 0 L56 0 C41 32 29 65 22 100"],
    8: [61, "M30.5 46 C15 46 6 37 6 23 C6 9 16 0 30.5 0 C45 0 55 9 55 23 C55 37 46 46 30.5 46 C13 46 3 57 3 73 C3 89 14 100 30.5 100 C47 100 58 89 58 73 C58 57 48 46 30.5 46"],
    9: [62, "M58 38 C54 50 44 58 30 58 C14 58 3 47 3 30 C3 12 14 0 31 0 C48 0 59 12 59 31 C59 58 38 86 14 99"],
    $: [59, "M55 27 C52 14 43 8 30 8 C15 8 5 16 5 29 C5 42 16 46 30 50 C46 54 56 59 56 72 C56 85 45 92 30 92 C15 92 6 85 3 73", "M30 -9 L30 109"],
    ",": [14, "M9 94 C10 104 8 112 3 118"],
  };
  const GAP = 23;
  const WEIGHT = 15;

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

  /** The same line with a point every `step`. */
  function even(points, step) {
    const out = [points[0]];
    let need = step;
    for (let i = 1; i < points.length; i++) {
      let [x, y] = points[i - 1];
      const [x1, y1] = points[i];
      let d = Math.hypot(x1 - x, y1 - y);
      while (d >= need) {
        x += ((x1 - x) * need) / d;
        y += ((y1 - y) * need) / d;
        out.push([x, y]);
        d -= need;
        need = step;
      }
      need -= d;
    }
    out.push(points[points.length - 1]);
    return out;
  }

  /** How wide a price is when its numbers are 100 high. */
  function widthOf(text) {
    let wide = -GAP;
    for (const c of text) wide += GLYPHS[c][0] + GAP;
    return wide + WEIGHT;
  }

  const time = (t) => Math.round(255 * (1 - Math.min(1, Math.max(0, t / SPAN))));

  /** One stroke, pressed harder in its middle, that takes from `at` to `at + long` to draw. */
  function stroke(ctx, points, { w, at = 0, long = 0, accent = false, press = 1, seed = 1, wobble = 0.35 }) {
    const p = even(points, Math.max(1.2, w * 0.28));
    const random = randomFrom(seed);
    const wave = [random() * 6, random() * 6, random() * 6];
    const blue = accent ? 255 : 0;
    const n = p.length - 1;
    const bent = p.map(([x, y], i) => {
      const s = i * 0.16;
      return [x + wobble * Math.sin(s + wave[0]), y + wobble * Math.sin(s * 0.83 + wave[1])];
    });
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const pass = (line, wide, force) => {
      for (let i = 0; i < n; i += 2) {
        const c = Math.round(255 * Math.min(1, force(i) * press));
        ctx.strokeStyle = `rgb(${c},${Math.round((time(at + (long * i) / n) * c) / 255)},${Math.round((blue * c) / 255)})`;
        ctx.lineWidth = wide * (1 + 0.03 * Math.sin(i * 0.21 + wave[2]));
        ctx.beginPath();
        ctx.moveTo(line[i][0], line[i][1]);
        for (let k = i + 1; k <= Math.min(n, i + 2); k++) ctx.lineTo(line[k][0], line[k][1]);
        ctx.stroke();
      }
    };
    pass(bent, w, () => 0.62);
    if (w < 6) return pass(bent, w * 0.72, () => 0.96);
    // A wide stroke is filled with several fine ones beside each other, so it has a direction, as graphite does.
    pass(bent, w * 0.86, () => 0.84);
    const lines = Math.round(w / 1.5);
    for (let l = 0; l < lines; l++) {
      const off = ((l + 0.5) / lines - 0.5) * w * 0.86 + (random() - 0.5) * 0.5;
      const force = 0.86 + random() * 0.14, beat = random() * 6;
      pass(bent.map(([x, y], i) => {
        const a = bent[Math.max(0, i - 1)], b = bent[Math.min(n, i + 1)];
        const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        return [x - ((b[1] - a[1]) / d) * off, y + ((b[0] - a[0]) / d) * off];
      }), w / lines * 0.8, (i) => force + 0.05 * Math.sin(i * 0.13 + beat));
    }
  }

  /** Writes a price with its top left corner at x, y. Returns its width. */
  function price(ctx, text, { x, y, high, at = 0, long = 0, press = 1, seed = 3, accent = false }) {
    const k = high / 100;
    const random = randomFrom(seed);
    const strokes = [];
    let left = x / k + WEIGHT / 2;
    let sum = 0;
    for (const c of text) {
      const [wide, ...lines] = GLYPHS[c];
      const lift = (random() - 0.5) * 2.4;
      for (const d of lines) {
        const points = trace(d).map(([px, py]) => [(left + px) * k, y + (py + lift) * k]);
        let l = 0;
        for (let i = 1; i < points.length; i++) l += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
        strokes.push([points, sum, l]);
        sum += l;
      }
      left += wide + GAP;
    }
    strokes.forEach(([points, before, l], i) => {
      stroke(ctx, points, { w: WEIGHT * k, at: at + (long * before) / sum, long: (long * l) / sum, press, accent, seed: seed + i * 7, wobble: 0.5 * k + 0.1 });
    });
    return widthOf(text) * k;
  }

  const fontOf = (item, size) => `${item.bold ? 600 : 400} ${size}px ${FONT}`;

  /** Breaks the words of an item into lines that fit. */
  function wrap(ctx, item) {
    let size = item.size;
    const width = item.width || 264;
    if (item.fit) {
      ctx.font = fontOf(item, 100);
      size = Math.min(size, ...item.text.split("\n").map((line) => (width / ctx.measureText(line).width) * 100));
    }
    ctx.font = fontOf(item, size);
    const lines = [];
    for (const part of item.text.split("\n")) {
      let line = "";
      for (const word of part.split(" ")) {
        const next = line ? `${line} ${word}` : word;
        if (line && ctx.measureText(next).width > width) {
          lines.push(line);
          line = word;
        } else line = next;
      }
      lines.push(line);
    }
    return { ...item, size, lines, leading: item.leading || size * 1.32, wide: Math.max(...lines.map((l) => ctx.measureText(l).width)) };
  }

  /** Writes words. Each line appears from left to right. */
  function words(ctx, item) {
    ctx.font = fontOf(item, item.size);
    let at = item.at || 0;
    item.lines.forEach((line, i) => {
      const wide = ctx.measureText(line).width;
      const x = item.centre ? item.x - wide / 2 : item.x;
      const y = item.y + i * item.leading;
      const long = item.at === undefined ? 0 : (item.long || 0.2) * (wide / item.wide);
      const blue = item.accent ? 255 : 0;
      const ink = ctx.createLinearGradient(x, 0, x + wide, 0);
      ink.addColorStop(0, `rgb(255,${time(at)},${blue})`);
      ink.addColorStop(1, `rgb(255,${time(at + long)},${blue})`);
      ctx.fillStyle = ink;
      ctx.fillText(line, x, y);
      at += long;
      if (item.underline) {
        const u = y + item.size * 0.3;
        stroke(ctx, trace(`M${x - 1} ${u + 0.6} C${x + wide * 0.3} ${u - 0.5} ${x + wide * 0.7} ${u - 0.2} ${x + wide + 2} ${u - 0.4}`), {
          w: Math.max(1.5, item.size * 0.085), at, long: item.at === undefined ? 0 : 0.12, accent: item.accent, seed: item.text.length,
        });
      }
    });
  }

  /** Makes a print of `wide` by `high` units, with `top` as its first unit. */
  function print(items, { wide, high, top = 0, scale }) {
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(wide * scale);
    canvas.height = Math.ceil(high * scale);
    const ctx = canvas.getContext("2d", { alpha: false });
    ctx.scale(canvas.width / wide, canvas.height / high);
    ctx.translate(0, -top);
    ctx.globalCompositeOperation = "lighten";
    const done = items.map((item) => {
      if (item.price) {
        const high100 = Math.min(item.high, (item.width || 264) / (widthOf(item.price) / 100));
        const y = item.y + (item.high - high100) * (item.settle ?? 0.5);
        const wideNow = price(ctx, item.price, { ...item, y, high: high100 });
        const out = { ...item, lines: [item.price], x: item.x, y: y + high100, size: high100, leading: high100, wide: wideNow };
        if (item.after) words(ctx, wrap(ctx, { ...item.after, x: item.x + wideNow + item.after.gap, y: y + high100 }));
        return out;
      }
      if (item.line) {
        stroke(ctx, trace(item.line), item);
        return null;
      }
      const set = wrap(ctx, item);
      words(ctx, set);
      return set;
    });
    return { canvas, items: done.filter(Boolean) };
  }

  globalThis.PriceyPencil = { SPAN, print, randomFrom, trace, even, widthOf };
})();
