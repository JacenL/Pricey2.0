// The tag: its paper, face, string and pencil. Everything is drawn around its hole, at 0,0.
(() => {
  "use strict";

  const { PINK, RUBBED, GREEN, WHITE, FLOOR, noise, trace, even, wax, stroke, dot } = window.Pencil;

  /** The outline of the paper: a tag with its two top corners cut off. */
  function corners({ w, h, top, cut }) {
    const x = w / 2;
    return [
      [-x + cut, -top], [x - cut, -top], [x, cut - top], [x, h - top], [-x, h - top], [-x, cut - top],
    ];
  }

  /** The same outline as cut by hand. It never changes, because paper does not wriggle. */
  function cutOut(size, inset = 0) {
    const c = corners({ ...size, w: size.w - inset * 2, h: size.h - inset * 2, top: size.top - inset });
    return even([...c, c[0]], 9).map(([x, y], i) => [x + noise(i / 3, 61) * 0.9, y + noise(i / 3, 62) * 0.9]);
  }

  function outline(ctx, points) {
    ctx.moveTo(points[0][0], points[0][1]);
    for (const p of points) ctx.lineTo(p[0], p[1]);
    ctx.closePath();
  }

  const holeSize = (size) => Math.min(15, Math.max(4.5, size.w * 0.034));

  /** A shadow, hatched with the same pencil. */
  function shadow(ctx, size, dpr, seed) {
    const lift = Math.min(12, size.w * 0.045);
    ctx.save();
    ctx.translate(lift, lift * 1.25);
    ctx.beginPath();
    outline(ctx, cutOut(size));
    ctx.fillStyle = "rgba(13, 33, 29, 0.28)";
    ctx.fill();
    ctx.clip();
    const line = [];
    const x = size.w / 2;
    for (let y = -size.top - size.w, i = 0; y < size.h + 20; y += 7, i++) {
      const a = [-x - 6, y + size.w * 0.8];
      const b = [x + 6, y];
      line.push(...(i % 2 ? [a, b] : [b, a]));
    }
    ctx.globalAlpha *= 0.55;
    stroke(ctx, line, { w: 3, fill: wax(ctx, FLOOR, dpr), seed, wobble: 1.5 });
    ctx.restore();
  }

  function paper(ctx, size, dpr, seed) {
    const hole = holeSize(size);
    ctx.beginPath();
    outline(ctx, cutOut(size));
    ctx.moveTo(hole, 0);
    ctx.arc(0, 0, hole, 0, Math.PI * 2);
    ctx.fillStyle = PINK;
    ctx.fill("evenodd");

    // The pencil line along the edge, with its ends overlapping.
    const inset = Math.min(7, 2 + size.w * 0.016);
    const w = Math.min(4.6, 1.9 + size.w * 0.006);
    const edge = cutOut(size, inset);
    const ink = wax(ctx, GREEN, dpr, 0.2);
    stroke(ctx, [...edge, ...edge.slice(1, 5)], { w, fill: ink, seed, wobble: 0.9 });

    const ring = [];
    for (let i = 0; i <= 26; i++) {
      const a = 1 + (i / 24) * Math.PI * 2;
      const r = hole + w * 0.9 + i * 0.05;
      ring.push([Math.cos(a) * r, Math.sin(a) * r]);
    }
    stroke(ctx, ring, { w, fill: ink, seed: seed + 5, wobble: 0.4 });
  }

  /** The bit of string that goes through the hole and over the top of the paper. */
  function loop(ctx, size, dpr, seed) {
    const w = Math.min(4, 2 + size.w * 0.006);
    stroke(ctx, trace(`M0 1 C-3 ${-size.top * 0.4} -2 ${-size.top * 0.8} 1 ${-size.top - 5}`), {
      w, fill: wax(ctx, WHITE, dpr, 0.2), seed, wobble: 0.4,
    });
  }

  /** Loose string: a curl on top of its head. */
  function curl(ctx, size, dpr, seed, sway) {
    const k = size.w / 96;
    const t = -size.top;
    const at = (x, y) => `${(x + sway * -y * 0.12) * k} ${t + y * k}`;
    const d = `M${at(1, 4)} C${at(-5, -12)} ${at(2, -27)} ${at(13, -25)} C${at(24, -22)} ${at(20, -8)} ${at(11, -11)} C${at(2, -15)} ${at(14, -36)} ${at(27, -33)}`;
    const points = trace(d);
    stroke(ctx, points, { w: 5.4 * k, fill: "rgba(13, 33, 29, 0.5)", seed, wobble: 0.3 });
    stroke(ctx, points, { w: 3 * k, fill: wax(ctx, WHITE, dpr, 0.2), seed, wobble: 0.3 });
  }

  const shift = (points, x, y, k) => points.map(([a, b]) => [x + a * k, y + b * k]);

  /**
   * The face, centred on 0,0.
   * look: where the eyes point, each -1 to 1. mood: calm, happy, busy or curious.
   * blink and lens go from 0 to 1.
   */
  function face(ctx, { look = [0, 0], mood = "calm", blink = 0, lens = 0 }, dpr, seed) {
    const ink = wax(ctx, GREEN, dpr, 0.14);
    const lx = look[0] * 5.5;
    const ly = look[1] * 4.5;

    for (const side of [-1, 1]) {
      const cheek = [];
      for (let i = 0; i < 7; i++) cheek.push([side * 31 + lx * 0.5 - 8 + i * 2.7, 12 + ly * 0.4 + (i % 2 ? 4.5 : -4.5)]);
      stroke(ctx, cheek, { w: 3, fill: wax(ctx, RUBBED, dpr, 0.2), seed: seed + side, wobble: 0.5 });
    }

    [-1, 1].forEach((side, i) => {
      const big = i === 1 ? lens : 0;
      const x = side * 16 + lx + big * 6;
      const y = ly - big * 3;
      if (big > 0) {
        const r = 22 * (0.5 + big * 0.5);
        dot(ctx, x, y, r, r, `rgba(255, 255, 255, ${0.6 * big})`, seed);
        const ring = [];
        for (let a = 0; a <= 26; a++) {
          ring.push([x + Math.cos(0.8 + a * 0.262) * r, y + Math.sin(0.8 + a * 0.262) * (r + a * 0.04)]);
        }
        stroke(ctx, ring, { w: 4, fill: ink, seed: seed + 3, wobble: 0.6 });
        stroke(ctx, [[x + r * 0.76, y + r * 0.76], [x + r * 1.5, y + r * 1.55]], { w: 6.5, fill: ink, seed: seed + 4, wobble: 0.5 });
      }

      // The brows do most of the acting. They are only there when it has something to say.
      const brows = {
        busy: side < 0 ? "M-6 -11 C-2 -12.5 2 -12.5 6 -11.5" : "M-6 -14 C-3 -18.5 3 -18.5 6 -15",
        curious: big > 0 ? null : `M${-6 * side} -14 C-2 -17 3 -17 ${6 * side} -13`,
        happy: `M${-5 * side} -13 C-2 -16 3 -16 ${6 * side} -12`,
      };
      if (brows[mood]) stroke(ctx, shift(trace(brows[mood]), x, y, 1), { w: 2.8, fill: ink, seed: seed + 20 + i, wobble: 0.3 });

      if (mood === "happy") {
        stroke(ctx, shift(trace("M-6 3 C-4 -5 4 -5 6 3"), x, y, 1), { w: 4.2, fill: ink, seed: seed + i, wobble: 0.3 });
      } else if (blink > 0.7) {
        stroke(ctx, shift([[-6, 0], [0, 1], [6, 0]], x, y + 2, 1 + big), { w: 3.6, fill: ink, seed, wobble: 0.3 });
      } else {
        const k = 1 + big * 0.9;
        dot(ctx, x, y, 5 * k, 7 * k * (1 - blink * 0.7), ink, seed + i);
      }
    });

    const mx = lx * 0.75 - lens * 9;
    const my = ly * 0.8 + lens * 2;
    if (mood === "busy") {
      // Its tongue sticks out when it writes.
      stroke(ctx, shift([[3.5, 15.5], [4.2, 19.5]], mx, my, 1), { w: 6, fill: wax(ctx, RUBBED, dpr, 0.1), seed, wobble: 0.2 });
    }
    const mouths = {
      calm: "M-7 11.5 C-4 17 5 17 8 10.5",
      happy: "M-10 10.5 C-6 21.5 7 21.5 11 9.5",
      busy: "M-6 14 C-2 15.5 4 15 9 12.5",
      curious: "M0 12 C-4 12 -4 19 0 19 C4 19 4 12.5 0.5 12",
    };
    stroke(ctx, shift(trace(mouths[mood]), mx, my, 1), { w: 3.4, fill: ink, seed: seed + 9, wobble: 0.3 });
  }

  /** The grease pencil itself. Its point is at x, y and it leans away at the angle. */
  function pencil(ctx, x, y, angle, k, dpr, seed) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.scale(k, k);
    const ink = wax(ctx, GREEN, dpr, 0.16);
    ctx.beginPath();
    outline(ctx, [[1, 0], [17, -6.5], [86, -7], [87, 6.5], [17, 6.5]]);
    ctx.fillStyle = WHITE;
    ctx.fill();
    // The wax point, and the steps where the paper was peeled away.
    ctx.beginPath();
    outline(ctx, [[-1, 0], [14, -5.6], [15, 5.6]]);
    ctx.fillStyle = GREEN;
    ctx.fill();
    stroke(ctx, [[1, -0.4], [17, -7], [86, -7.4]], { w: 2.4, fill: ink, seed, wobble: 0.3 });
    stroke(ctx, [[1, 0.4], [17, 7], [87, 7]], { w: 2.4, fill: ink, seed: seed + 1, wobble: 0.3 });
    stroke(ctx, trace("M86 -7.4 C90 -5 90 5 87 7"), { w: 2.4, fill: ink, seed: seed + 2, wobble: 0.2 });
    stroke(ctx, [[27, -7], [23, 7]], { w: 2, fill: ink, seed: seed + 3, wobble: 0.3 });
    stroke(ctx, [[74, -7], [73, 7]], { w: 6, fill: wax(ctx, PINK, dpr, 0.1), seed: seed + 4, wobble: 0.3 });
    ctx.restore();
  }

  window.Tag = { shadow, paper, loop, curl, face, pencil };
})();
