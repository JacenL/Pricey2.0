// The two materials of this sketch: a thick piece of board, and thread.
// Everything is drawn on a 2D canvas with a little 3D arithmetic, so the page needs no library.
// Sizes on the tag are in "units". Its origin is the punched hole, x to the right and y down.
(() => {
  const W = 346;
  const H = 500;
  const HOLE_Y = 40;
  const HOLE_R = 12;
  const RING_R = 25;
  const CUT = 52;
  const TEAR = 420;
  const THICK = 18;
  const PAD = 3;
  const LENS = 1700;
  const LIGHT = [-0.42, -0.5, 0.757];

  const COLOR = {
    board: "#F4D06F",
    ink: "#2A1520",
    beet: "#971C42",
    cotton: "#FFF4DC",
  };
  const THREAD = {
    cotton: { dark: "#A8906C", mid: "#F3E4C4", light: "#FFFBF0" },
    raspberry: { dark: "#7D1433", mid: "#D9365E", light: "#F78CA5" },
  };

  function randomFrom(seed) {
    let a = seed;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Where a point of the tag lands on the screen. The board can curl along its length.
  function project(pose, x, y, z) {
    const c = pose.bend;
    let py = y;
    let pz = z;
    if (Math.abs(c) > 1e-6) {
      const a = c * y;
      py = Math.sin(a) / c - z * Math.sin(a);
      pz = (1 - Math.cos(a)) / c + z * Math.cos(a);
    }
    const x1 = x * Math.cos(pose.yaw) + pz * Math.sin(pose.yaw);
    const z1 = -x * Math.sin(pose.yaw) + pz * Math.cos(pose.yaw);
    const y2 = py * Math.cos(pose.pitch) - z1 * Math.sin(pose.pitch);
    const z2 = py * Math.sin(pose.pitch) + z1 * Math.cos(pose.pitch);
    const x3 = x1 * Math.cos(pose.roll) - y2 * Math.sin(pose.roll);
    const y3 = x1 * Math.sin(pose.roll) + y2 * Math.cos(pose.roll);
    const f = (pose.s * LENS) / Math.max(60, LENS - z2 * Math.min(pose.s, 1.5));
    return [pose.x + x3 * f, pose.y + y3 * f];
  }

  function brightness(pose, nx, ny, nz, y) {
    const a = pose.bend * y;
    const by = ny * Math.cos(a) - nz * Math.sin(a);
    const bz = ny * Math.sin(a) + nz * Math.cos(a);
    const x1 = nx * Math.cos(pose.yaw) + bz * Math.sin(pose.yaw);
    const z1 = -nx * Math.sin(pose.yaw) + bz * Math.cos(pose.yaw);
    const y2 = by * Math.cos(pose.pitch) - z1 * Math.sin(pose.pitch);
    const z2 = by * Math.sin(pose.pitch) + z1 * Math.cos(pose.pitch);
    const x3 = x1 * Math.cos(pose.roll) - y2 * Math.sin(pose.roll);
    const y3 = x1 * Math.sin(pose.roll) + y2 * Math.cos(pose.roll);
    return x3 * LIGHT[0] + y3 * LIGHT[1] + z2 * LIGHT[2];
  }

  // The outline of the board between two heights. A torn edge keeps the teeth of the punched line.
  function contour(from, to) {
    const half = W / 2;
    const top = from - HOLE_Y;
    const bottom = to - HOLE_Y;
    const corners =
      from === 0
        ? [[-half + CUT, top], [half - CUT, top], [half, top + CUT], [half, bottom], [-half, bottom], [-half, top + CUT]]
        : [[-half, top], [half, top], [half, bottom], [-half, bottom]];
    const points = [];
    corners.forEach((a, i) => {
      const b = corners[(i + 1) % corners.length];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const torn = a[1] === b[1] && Math.abs(a[1] + HOLE_Y - TEAR) < 1;
      const steps = torn ? 52 : Math.max(2, Math.round(length / 42));
      const inset = 3 / length;
      for (let k = 0; k < steps; k++) {
        let t = k / steps;
        if (k === 0) t = inset;
        const bite = torn && k % 2 ? (from === 0 ? -2.4 : 2.4) : 0;
        points.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t + bite]);
      }
      points.push([a[0] + (b[0] - a[0]) * (1 - inset), a[1] + (b[1] - a[1]) * (1 - inset)]);
    });
    return points;
  }

  const holeRim = Array.from({ length: 28 }, (_, i) => {
    const a = (-i / 28) * Math.PI * 2;
    return [Math.cos(a) * HOLE_R, Math.sin(a) * HOLE_R];
  });
  const outlines = new Map();
  function outlineOf(from, to) {
    const key = `${from}-${to}`;
    if (!outlines.has(key)) outlines.set(key, contour(from, to));
    return outlines.get(key);
  }

  function trace(ctx, points) {
    points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
  }

  function facesUs(pose) {
    const a = project(pose, -60, 120, 0);
    const b = project(pose, 60, 120, 0);
    const c = project(pose, 0, 240, 0);
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0;
  }

  // The coloured core of the board, seen at its edge and inside the hole.
  function drawCore(ctx, pose, points) {
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      const p = project(pose, a[0], a[1], THICK / 2);
      const q = project(pose, b[0], b[1], THICK / 2);
      const r = project(pose, b[0], b[1], -THICK / 2);
      const s = project(pose, a[0], a[1], -THICK / 2);
      const area = (q[0] - p[0]) * (s[1] - p[1]) - (q[1] - p[1]) * (s[0] - p[0]);
      if (area > 0) continue;
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const light = brightness(pose, (b[1] - a[1]) / length, -(b[0] - a[0]) / length, 0, a[1]);
      const m = Math.max(0, Math.min(1, 0.5 + light * 0.6));
      const color = `rgb(${Math.round(104 + 100 * m)},${Math.round(18 + 40 * m)},${Math.round(44 + 52 * m)})`;
      ctx.beginPath();
      trace(ctx, [p, q, r, s]);
      ctx.fillStyle = color;
      ctx.strokeStyle = color;
      ctx.lineWidth = 0.6;
      ctx.fill();
      ctx.stroke();
    }
  }

  // Lays the printed face over the curled board in small pieces.
  function drawPrint(ctx, pose, print, front, from, to) {
    const side = front ? 1 : -1;
    const k = print.scale;
    const columns = 4;
    const rows = Math.max(1, Math.round((to - from) / 42));
    const width = (W + PAD * 2) / columns;
    const top = from === 0 ? -PAD : from;
    const height = (to + (to === H ? PAD : 0) - top) / rows;
    const z = (THICK / 2) * side;
    const at = (tx, ty) => project(pose, (tx - W / 2) * side, ty - HOLE_Y, z);
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < columns; i++) {
        const tx = -PAD + i * width;
        const ty = top + j * height;
        const a = at(tx, ty);
        const b = at(tx + width, ty);
        const c = at(tx, ty + height);
        const d = at(tx + width, ty + height);
        const ux = (b[0] - a[0] + d[0] - c[0]) / 2 / width;
        const uy = (b[1] - a[1] + d[1] - c[1]) / 2 / width;
        const vx = (c[0] - a[0] + d[0] - b[0]) / 2 / height;
        const vy = (c[1] - a[1] + d[1] - b[1]) / 2 / height;
        const mx = (a[0] + b[0] + c[0] + d[0]) / 4;
        const my = (a[1] + b[1] + c[1] + d[1]) / 4;
        const spill = 0.6;
        const x0 = i ? -spill : 0;
        const y0 = j ? -spill : 0;
        const x1 = width + (i < columns - 1 ? spill : 0);
        const y1 = height + (j < rows - 1 ? spill : 0);
        ctx.save();
        ctx.transform(ux, uy, vx, vy, mx, my);
        ctx.drawImage(
          print.canvas,
          (tx + PAD + x0) * k, (ty + PAD + y0) * k, (x1 - x0) * k, (y1 - y0) * k,
          x0 - width / 2, y0 - height / 2, x1 - x0, y1 - y0,
        );
        ctx.restore();
      }
    }
  }

  function drawLight(ctx, pose, points, front, from, to) {
    const side = front ? 1 : -1;
    const top = project(pose, 0, from - HOLE_Y, 0);
    const bottom = project(pose, 0, to - HOLE_Y, 0);
    if (Math.hypot(top[0] - bottom[0], top[1] - bottom[1]) < 4) return;
    const fall = ctx.createLinearGradient(top[0], top[1], bottom[0], bottom[1]);
    for (let i = 0; i <= 6; i++) {
      const y = from + ((to - from) * i) / 6 - HOLE_Y;
      const d = brightness(pose, 0, 0, side, y) - 0.815; // 0.815 is the light at rest
      fall.addColorStop(
        i / 6,
        d > 0 ? `rgba(255,250,225,${Math.min(0.2, d * 0.8)})` : `rgba(74,26,30,${Math.min(0.62, -d * 0.72)})`,
      );
    }
    const z = (THICK / 2) * side;
    ctx.beginPath();
    trace(ctx, points.map((p) => project(pose, p[0], p[1], z)));
    if (from === 0) trace(ctx, holeRim.map((p) => project(pose, p[0], p[1], z)));
    ctx.fillStyle = fall;
    ctx.fill("evenodd");
    // A bright line where the lamp catches the cut edge.
    ctx.lineWidth = Math.min(1.4, 1.1 * pose.s);
    ctx.lineCap = "round";
    for (let i = 0; i < points.length; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const light = brightness(pose, (b[1] - a[1]) / length, -(b[0] - a[0]) / length, 0, a[1]);
      if (light < 0.05) continue;
      const p = project(pose, a[0], a[1], z);
      const q = project(pose, b[0], b[1], z);
      ctx.strokeStyle = `rgba(255,251,230,${Math.min(0.85, light * 1.3)})`;
      ctx.beginPath();
      ctx.moveTo(p[0], p[1]);
      ctx.lineTo(q[0], q[1]);
      ctx.stroke();
    }
  }

  function drawTag(ctx, pose, prints, from = 0, to = H) {
    const points = outlineOf(from, to);
    const front = facesUs(pose);
    drawCore(ctx, pose, points);
    if (from === 0) drawCore(ctx, pose, holeRim);
    const print = prints[front ? 0 : 1];
    if (print) {
      drawPrint(ctx, pose, print, front, from, to);
      drawLight(ctx, pose, points, front, from, to);
    }
    return front;
  }

  // A soft shadow is blurred once and then stretched into place.
  function makeShadow(makeCanvas) {
    const margin = 70;
    const canvas = makeCanvas((W + margin * 2) / 2, (H + margin * 2) / 2);
    const ctx = canvas.getContext("2d");
    const away = 4000;
    ctx.shadowColor = "rgba(8,4,8,1)";
    ctx.shadowBlur = 26;
    ctx.shadowOffsetX = away;
    ctx.beginPath();
    trace(ctx, outlineOf(0, H).map(([x, y]) => [(x + W / 2 + margin) / 2 - away, (y + HOLE_Y + margin) / 2]));
    ctx.fill();
    return { canvas, margin };
  }

  function drawShadow(ctx, pose, shadow, strength, lift) {
    const o = project(pose, 0, 0, 0);
    const u = project(pose, 100, 0, 0);
    const v = project(pose, 0, 400, 0);
    ctx.save();
    ctx.globalAlpha = strength;
    ctx.transform(
      (u[0] - o[0]) / 100, (u[1] - o[1]) / 100, (v[0] - o[0]) / 400, (v[1] - o[1]) / 400,
      o[0] + lift * 0.62, o[1] + lift,
    );
    ctx.drawImage(
      shadow.canvas,
      -W / 2 - shadow.margin, -HOLE_Y - shadow.margin, W + shadow.margin * 2, H + shadow.margin * 2,
    );
    ctx.restore();
  }

  function follow(ctx, points) {
    ctx.beginPath();
    ctx.moveTo(points[0][0], points[0][1]);
    for (let i = 1; i < points.length - 1; i++) {
      const [x, y] = points[i];
      const [nx, ny] = points[i + 1];
      ctx.quadraticCurveTo(x, y, (x + nx) / 2, (y + ny) / 2);
    }
    const end = points[points.length - 1];
    ctx.lineTo(end[0], end[1]);
  }

  // Two-ply thread: a dark side, a lit side and the twist.
  function drawThread(ctx, points, kind, width, shadow = 0.42) {
    if (points.length < 2) return;
    const tone = THREAD[kind];
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (shadow) {
      ctx.save();
      ctx.translate(width * 0.22, width * 0.5);
      follow(ctx, points);
      ctx.strokeStyle = `rgba(12,5,8,${shadow})`;
      ctx.lineWidth = width * 1.25;
      ctx.stroke();
      ctx.restore();
    }
    follow(ctx, points);
    ctx.strokeStyle = tone.dark;
    ctx.lineWidth = width;
    ctx.stroke();
    ctx.save();
    ctx.translate(-width * 0.09, -width * 0.11);
    ctx.strokeStyle = tone.mid;
    ctx.lineWidth = width * 0.74;
    ctx.stroke();
    ctx.restore();
    ctx.beginPath();
    const pitch = width * 1.15;
    let rest = pitch / 2;
    for (let i = 1; i < points.length; i++) {
      const [ax, ay] = points[i - 1];
      const [bx, by] = points[i];
      const length = Math.hypot(bx - ax, by - ay);
      if (length < 1e-3) continue;
      const tx = (bx - ax) / length;
      const ty = (by - ay) / length;
      while (rest < length) {
        const x = ax + tx * rest;
        const y = ay + ty * rest;
        const across = width * 0.3;
        const along = width * 0.34;
        ctx.moveTo(x - ty * across - tx * along, y + tx * across - ty * along);
        ctx.lineTo(x + ty * across + tx * along, y - tx * across + ty * along);
        rest += pitch;
      }
      rest -= length;
    }
    ctx.strokeStyle = tone.light;
    ctx.lineWidth = width * 0.2;
    ctx.stroke();
    ctx.restore();
  }

  function drawKnot(ctx, x, y, kind, width) {
    const w = width;
    drawThread(ctx, [[x - w * 1.1, y + w * 0.5], [x, y - w * 0.7], [x + w * 1.1, y + w * 0.45]], kind, w * 1.05, 0.35);
    drawThread(ctx, [[x - w * 0.9, y - w * 0.5], [x + w * 0.1, y + w * 0.5], [x + w * 1.2, y - w * 0.35]], kind, w, 0);
  }

  // The face, drawn where the board is, so it bends and turns with it.
  function drawFace(ctx, pose, front, look) {
    const side = front ? 1 : -1;
    const y = 50;
    const o = project(pose, 0, y, (THICK / 2) * side);
    const u = project(pose, 10 * side, y, (THICK / 2) * side);
    const v = project(pose, 0, y + 10, (THICK / 2) * side);
    ctx.save();
    ctx.transform((u[0] - o[0]) / 10, (u[1] - o[1]) / 10, (v[0] - o[0]) / 10, (v[1] - o[1]) / 10, o[0], o[1]);
    ctx.translate(look.x * 5, look.y * 4);
    ctx.fillStyle = COLOR.ink;
    ctx.strokeStyle = COLOR.ink;
    ctx.lineCap = "round";
    const big = 1 + look.wide * 0.55;
    for (const at of [-24, 24]) {
      ctx.save();
      ctx.translate(at, 0);
      if (look.open < 0.2) {
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(-6, -1);
        ctx.quadraticCurveTo(0, 4.5, 6, -1);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.ellipse(0, 0, 5.6 * big, 7.4 * big * look.open, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#FFF9E6";
        ctx.beginPath();
        ctx.arc(-1.7 * big + look.x * 1.2, -2.8 * big * look.open + look.y, 1.8 * big * look.open, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = COLOR.ink;
      }
      ctx.restore();
    }
    ctx.lineWidth = 3;
    ctx.beginPath();
    if (look.wide > 0.5) ctx.ellipse(0, 13, 3.2, 3.8, 0, 0, Math.PI * 2);
    else {
      ctx.moveTo(-7, 9);
      ctx.quadraticCurveTo(0, 16, 7, 9);
    }
    ctx.stroke();
    ctx.restore();
  }

  const SHOW = '"Mochiy Pop P One"';
  const TEXT = '"Zen Maru Gothic"';
  function fontOf(item, size) {
    return item.show ? `400 ${size}px ${SHOW}` : `${item.bold ? 700 : 500} ${size}px ${TEXT}`;
  }

  // Turns a list of words into lines with places on the tag.
  function layout(ctx, items) {
    return items.map((item) => {
      const width = item.width || W - 56;
      let size = item.size;
      if (item.fit) {
        ctx.font = fontOf(item, 100);
        const widest = Math.max(...item.text.split("\n").map((line) => ctx.measureText(line).width));
        size = Math.min(size, (width / widest) * 100);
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
      const leading = item.leading ? item.leading * (size / item.size) : size * 1.2;
      const widest = Math.max(...lines.map((line) => ctx.measureText(line).width));
      return { ...item, size, lines, leading, widest };
    });
  }

  // Prints one face of the tag: board, fibres, ring, punched line and words.
  function print(makeCanvas, page, scale) {
    const canvas = makeCanvas(Math.ceil((W + PAD * 2) * scale), Math.ceil((H + PAD * 2) * scale));
    const ctx = canvas.getContext("2d");
    const random = randomFrom(page.seed || 7);
    ctx.scale(scale, scale);
    ctx.translate(PAD, PAD);
    ctx.save();
    ctx.beginPath();
    trace(ctx, outlineOf(0, H).map(([x, y]) => [x + W / 2, y + HOLE_Y]));
    ctx.fillStyle = COLOR.board;
    ctx.fill();
    ctx.clip();
    if (page.stub && page.stub.solid) {
      ctx.fillStyle = COLOR.beet;
      ctx.fillRect(0, TEAR, W, H - TEAR);
    }
    ctx.lineCap = "round";
    for (let i = 0; i < 260; i++) {
      const x = random() * W;
      const y = random() * H;
      const a = random() * Math.PI * 2;
      const length = 1.5 + random() * 5;
      const pick = random();
      ctx.strokeStyle = pick < 0.5 ? "rgba(255,252,235,.36)" : pick < 0.88 ? "rgba(150,90,30,.15)" : "rgba(163,36,74,.24)";
      ctx.lineWidth = 0.4 + random() * 0.5;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(
        x + Math.cos(a) * length * 0.5 + random() * 3, y + Math.sin(a) * length * 0.5 + random() * 3,
        x + Math.cos(a) * length, y + Math.sin(a) * length,
      );
      ctx.stroke();
    }
    ctx.restore();

    ctx.fillStyle = COLOR.beet;
    ctx.beginPath();
    ctx.arc(W / 2, HOLE_Y, RING_R, 0, 7);
    ctx.fill();
    ctx.strokeStyle = "rgba(255,190,200,.4)";
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(W / 2, HOLE_Y, RING_R - 1, Math.PI * 0.95, Math.PI * 1.6);
    ctx.stroke();

    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = "#000";
    ctx.beginPath();
    ctx.arc(W / 2, HOLE_Y, HOLE_R, 0, 7);
    ctx.fill();
    for (let x = 6.65; x < W; x += 13.3) {
      ctx.beginPath();
      ctx.arc(x, TEAR, 2.3, 0, 7);
      ctx.fill();
    }
    ctx.globalCompositeOperation = "source-over";

    const items = layout(ctx, page.items);
    for (const item of items) {
      ctx.font = fontOf(item, item.size);
      item.lines.forEach((line, i) => {
        const y = item.y + i * item.leading;
        ctx.fillStyle = item.color === COLOR.board ? "rgba(60,5,25,.55)" : "rgba(255,252,235,.55)";
        ctx.fillText(line, item.x, y + (item.color === COLOR.board ? -0.8 : 0.9));
        ctx.fillStyle = item.color || COLOR.ink;
        ctx.fillText(line, item.x, y);
        if (item.underline) {
          const width = ctx.measureText(line).width;
          ctx.strokeStyle = item.color || COLOR.ink;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.moveTo(item.x, y + 5);
          ctx.quadraticCurveTo(item.x + width * 0.4, y + 6.8, item.x + width, y + 4.6);
          ctx.stroke();
        }
      });
    }
    return { canvas, scale, items, page };
  }

  globalThis.PriceyTag = {
    W, H, HOLE_Y, HOLE_R, TEAR, LENS, COLOR,
    randomFrom, project, outlineOf, drawTag, makeShadow, drawShadow, drawThread, drawKnot, drawFace, print, fontOf,
  };
})();
