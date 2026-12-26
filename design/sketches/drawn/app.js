// The five moments, and how one flows into the next.
(() => {
  "use strict";

  const { GREEN, WHITE, FLOOR, clamp, mix, hash, noise, trace, soften, even, wax, stroke, patch, lettering, write } = window.Pencil;
  const { Photo, Things, Tag } = window;

  const stage = document.getElementById("stage");
  const canvas = document.getElementById("paper");
  const targets = document.getElementById("targets");
  const words = document.getElementById("words");
  const ctx = canvas.getContext("2d");
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)");

  // All sizes are in points on a screen 402 wide. `scale` fits them to this screen.
  const view = { W: 402, H: 874, B: 874, scale: 1, dpr: 2, zoom: 0.5 };
  const cam = { x: 1965, y: Photo.h / 2, speed: 0, clock: 0 };

  const photo = new Image();
  let photoReady = false;
  let dirty = true;

  /** What is happening now. `at` is when it started. */
  let now = { name: "first", at: 0, thing: null };
  let before = null;
  let found = null; // The name and price on the tag. A correction replaces it.
  let writing = null; // When the pencil writes: { at, for }
  let missed = null;
  let pressed = null;
  let focused = null;

  const clock = () => performance.now();
  const smooth = (k) => k * k * (3 - 2 * k);
  const out = (k) => 1 - (1 - k) ** 3;
  const over = (k) => 1 + 2.3 * (k - 1) ** 3 + 1.3 * (k - 1) ** 2;

  // ---------------------------------------------------------------- the photo

  /** The small movement of a phone held in a hand. */
  function sway(t) {
    if (calm.matches) return [0, 0];
    return [
      5 * noise(t / 900, 21) + 1.6 * noise(t / 260, 22),
      4 * noise(t / 1000, 31) + 1.4 * noise(t / 300, 32),
    ];
  }

  function toScreen([px, py], late = 0) {
    const [dx, dy] = sway(cam.clock - late);
    return [(px - cam.x) * view.zoom + view.W / 2 + dx, (py - cam.y) * view.zoom + view.H / 2 + dy];
  }

  /** Stops at the edge of the photo. Returns false when it had to. */
  function keepInside() {
    const half = (view.W / 2 + 8) / view.zoom;
    const wanted = cam.x;
    cam.x = clamp(cam.x, half, Photo.w - half);
    return cam.x === wanted;
  }

  const middle = (points) => {
    const sum = points.reduce((a, p) => [a[0] + p[0], a[1] + p[1]], [0, 0]);
    return [sum[0] / points.length, sum[1] / points.length];
  };

  /** The shape with its corners rounded a little, but its sides where they were. */
  const shapes = new Map();
  function rounded(thing) {
    if (!shapes.has(thing.id)) shapes.set(thing.id, soften(even([...thing.shape, thing.shape[0]], 34).slice(0, -1), 2));
    return shapes.get(thing.id);
  }

  /** The loose line around a thing, on the screen. It overlaps where it began. */
  function lineAround(thing, room, late = 0) {
    const c = middle(thing.shape);
    const wide = rounded(thing);
    const screen = wide.map((p, i) => {
      const a = wide[(i + wide.length - 1) % wide.length];
      const b = wide[(i + 1) % wide.length];
      let nx = b[1] - a[1];
      let ny = a[0] - b[0];
      const d = Math.hypot(nx, ny) || 1;
      if (nx * (p[0] - c[0]) + ny * (p[1] - c[1]) < 0) {
        nx = -nx;
        ny = -ny;
      }
      const away = (room + 1.8 * noise(i / 9, 77)) / view.zoom;
      return toScreen([p[0] + (nx / d) * away, p[1] + (ny / d) * away], late);
    });
    // A hand never closes a loop exactly.
    const start = Math.floor(screen.length * 0.4);
    const loop = [...screen.slice(start), ...screen.slice(0, start)];
    const m = middle(loop);
    const tail = loop.slice(0, 7).map(([x, y], i) => {
      const k = 1 + 0.006 * (i + 1);
      return [m[0] + (x - m[0]) * k, m[1] + (y - m[1]) * k];
    });
    return [...loop, ...tail];
  }

  function boxOf(thing) {
    const on = even(lineAround(thing, 9), 8).filter(([x, y]) => x > -4 && x < view.W + 4 && y > -4 && y < view.H + 4);
    if (!on.length) return null;
    const xs = on.map((p) => p[0]);
    const ys = on.map((p) => p[1]);
    return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  }

  const inView = () => Things.filter((thing) => {
    const box = boxOf(thing);
    return box && box.right - box.left > 34 && box.bottom - box.top > 24;
  });

  function hit(x, y) {
    let best = null;
    let nearest = 24; // Close enough: the touch area of a thin thing is still 44 points.
    for (const thing of inView()) {
      const p = thing.shape.map((q) => toScreen(q));
      let inside = false;
      let gap = Infinity;
      for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
        const [ax, ay] = p[i];
        const [bx, by] = p[j];
        if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
        const k = clamp(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2), 0, 1);
        gap = Math.min(gap, Math.hypot(x - ax - (bx - ax) * k, y - ay - (by - ay) * k));
      }
      if (inside) gap = 0;
      if (gap < nearest) {
        nearest = gap;
        best = thing;
      }
    }
    return best;
  }

  // ------------------------------------------------------------------ the tag

  const isRange = () => found && found.price.includes("to");
  const priceTop = () => (isRange() ? 78 : 74);
  const hasVersions = () => found && found.versions && !found.corrected;

  /** Puts the tag next to the thing, never over it. */
  function beside(w, h, top) {
    const box = boxOf(now.thing) || { left: 0, right: view.W, top: view.H * 0.3, bottom: view.H * 0.4 };
    const centre = (box.top + box.bottom) / 2;
    const y = centre < view.H * 0.45 ? box.bottom + 34 : box.top - 30 - h;
    const x = mix((box.left + box.right) / 2, view.W / 2, 0.55);
    return {
      x: clamp(x, w / 2 + 14, view.W - w / 2 - 14),
      y: clamp(y, 58, Math.max(58, view.B - 92 - h)) + top,
      w, h, top,
    };
  }

  /** Where the tag is, and how big, in each moment. */
  function pose(name) {
    if (name === "first") {
      const size = clamp((view.B - 480) / 122, 1.6, 3.2);
      return { x: view.W / 2, y: 88, w: view.W + 74, h: view.H + 90, top: 34, cut: 122, turn: 0, faceY: (view.B - 482) * 0.54, face: size };
    }
    if (name === "look") {
      return { x: view.W - 68, y: view.B - 80, w: 96, h: 170, top: 16, cut: 25, turn: -0.07, faceY: 31, face: 0.8 };
    }
    if (name === "closer") return { ...beside(236, 206, 22), cut: 56, turn: 0, faceY: 60, face: 1.35 };
    if (name === "thanks") return { ...beside(268, 206, 22), cut: 56, turn: 0, faceY: 52, face: 1.25 };
    if (name === "price") {
      const size = hasVersions() ? [320, 330] : isRange() ? [304, 284] : [244, 318];
      return { ...beside(...size, 22), cut: 56, turn: 0, faceY: 38, face: 1.12 };
    }
    const w = Math.min(view.W - 22, 400);
    const h = name === "fix" ? 404 : 228 + 134 * found.details.length;
    return { x: view.W / 2, y: view.B - 14 - h + 30, w, h, top: 30, cut: 78, turn: 0, faceY: 40, face: 0.95 };
  }

  const BACK = new Set(["details", "fix"]);

  /** One move of the tag, from where it was to where it goes. */
  let move = { from: pose("first"), to: pose("first"), at: 0, for: 0, ease: smooth, swing: 0, flip: false };

  function place(t) {
    const k = move.for ? clamp((t - move.at) / move.for, 0, 1) : 1;
    const e = move.ease(k);
    const p = {};
    for (const key of Object.keys(move.to)) p[key] = mix(move.from[key], move.to[key], e);
    const s = (t - move.at) / 1000;
    if (move.swing && !calm.matches) p.turn += move.swing * Math.min(1, s / 0.07) * Math.exp(-3.4 * s) * Math.cos(10 * s);
    p.flip = move.flip ? smooth(k) : 1;
    return p;
  }

  function go(name, change = {}) {
    const t = clock();
    const from = place(t);
    before = now;
    now = { name, at: t, thing: change.thing !== undefined ? change.thing : now.thing };
    if (change.found) found = change.found;
    writing = null;
    missed = null;
    pressed = null;

    const to = pose(name);
    const still = calm.matches;
    move = { from, to, at: t, for: still ? 0 : 260, ease: out, swing: 0, flip: false };
    if (BACK.has(name) !== BACK.has(before.name)) Object.assign(move, { for: still ? 0 : 420, ease: smooth, flip: !still });
    else if (name === "look") Object.assign(move, { for: still ? 0 : before.name === "first" ? 620 : 380, ease: before.name === "first" ? over : smooth });
    else if (before.name === "look") Object.assign(move, { for: still ? 0 : 270, ease: over, swing: to.x < from.x ? 0.2 : -0.2 });
    else if (name === "price") move.swing = 0.06;

    if (name === "price" && change.write && !still) {
      writing = before.name === "look" ? { at: t + 70, for: isRange() ? 360 : 310 } : { at: t + 140, for: 480 };
    }
    if (now.thing && name !== "look") tie(before.name === "look");
    if (name === "look") {
      now.thing = null;
      string = null;
    }
    dirty = true;
    rebuild();
  }

  // --------------------------------------------------------------- the string

  let string = null;

  /** Ties the tag to the nearest spot on the line around the thing. */
  function tie(fresh) {
    const line = even(lineAround(now.thing, 6), 6).filter(([x, y]) => x > 6 && x < view.W - 6 && y > 6 && y < view.H - 6);
    const hole = [move.to.x, move.to.y];
    let end = [view.W / 2, view.H / 2];
    let nearest = Infinity;
    for (const p of line) {
      const d = Math.hypot(p[0] - hole[0], p[1] - hole[1]);
      if (d < nearest) {
        nearest = d;
        end = p;
      }
    }
    const from = place(clock());
    if (fresh || !string) {
      const nodes = [];
      for (let i = 0; i <= 16; i++) {
        const x = mix(from.x, end[0], i / 16);
        const y = mix(from.y, end[1], i / 16);
        nodes.push([x, y, x, y]);
      }
      string = { nodes, end, last: clock() };
    }
    string.long = nearest * 1.06 + 12;
    if (calm.matches) for (let i = 0; i < 240; i++) pull(hole);
  }

  /** One small step of time for the string. */
  function pull(hole) {
    const n = string.nodes;
    const part = string.long / (n.length - 1);
    for (const p of n) {
      const vx = (p[0] - p[2]) * 0.975;
      const vy = (p[1] - p[3]) * 0.975;
      p[2] = p[0];
      p[3] = p[1];
      p[0] += vx;
      p[1] += vy + 0.13;
    }
    for (let round = 0; round < 14; round++) {
      n[0][0] = hole[0];
      n[0][1] = hole[1];
      n[n.length - 1][0] = string.end[0];
      n[n.length - 1][1] = string.end[1];
      for (let i = 1; i < n.length; i++) {
        const a = n[i - 1];
        const b = n[i];
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const d = Math.hypot(dx, dy) || 0.01;
        const fix = ((d - part) / d) * 0.5;
        a[0] += dx * fix;
        a[1] += dy * fix;
        b[0] -= dx * fix;
        b[1] -= dy * fix;
      }
    }
  }

  // ----------------------------------------------------------------- drawing

  const text = (say, x, y, size, { weight = 400, color = GREEN, align = "left", room = Infinity } = {}) => {
    ctx.font = `${weight} ${size}px Shantell, sans-serif`;
    let wide = ctx.measureText(say).width;
    if (wide > room) {
      ctx.font = `${weight} ${(size * room) / wide}px Shantell, sans-serif`;
      wide = room;
    }
    ctx.textAlign = align;
    ctx.fillStyle = color;
    ctx.fillText(say, x, y);
    return wide;
  };

  const ink = (color, cover) => wax(ctx, color, view.dpr, cover);

  /** A line under words that lead somewhere. */
  const underline = (x, y, wide, seed) => {
    stroke(ctx, [[x - 2, y + 1], [x + wide * 0.4, y - 0.6], [x + wide + 3, y + 0.6]], { w: 2.6, fill: ink(GREEN), seed, wobble: 0.8 });
  };

  /** Words with a ring around them: something to choose. */
  function ringed(id, say, x, y, w, h, seed) {
    const push = pressed === id ? 0.95 : 1;
    const ring = [];
    // One quick turn around the word that starts high on the left and overshoots.
    for (let i = 0; i <= 64; i++) {
      const a = -2.5 + (i / 54) * Math.PI * 2;
      const grow = push * (0.9 + 0.1 * (i / 54));
      ring.push([x + Math.cos(a) * (w / 2) * grow, y + Math.sin(a) * (h / 2) * grow - Math.cos(a) * 2.5]);
    }
    stroke(ctx, ring, { w: pressed === id ? 4.6 : 3, fill: ink(GREEN), seed, wobble: 1.3 });
    text(say, x, y + 6, 17, { weight: 600, align: "center", room: w - 22 });
  }

  function mainButton(id, say, x, y, w, h, color, on, seed) {
    const down = pressed === id;
    patch(ctx, x + (down ? 2 : 0), y + (down ? 2 : 0), w, h, { color, dpr: view.dpr, seed: down ? seed + 9 : seed });
    text(say, x + w / 2, y + h / 2 + 7 + (down ? 2 : 0), 19, { weight: 700, color: on, align: "center" });
  }

  const boil = (t) => (calm.matches ? 0 : Math.floor(t / 210) % 3);

  let cached = { key: "" };
  function letters() {
    const [height, room] = isRange() ? [46, 262] : [90, 190];
    const key = found.price + height;
    if (cached.key !== key) cached = { key, value: lettering(found.price, height, room) };
    return cached.value;
  }

  /** What is on the tag in a moment. 0,0 is the hole. Returns where the pencil is, if it writes. */
  function contents(name, t, seed) {
    if (name === "first") {
      const y = view.B - 88;
      const x = 36 - view.W / 2;
      text("Point your camera at", x, y - 372, 30, { weight: 700 });
      text("things. Tap one to see", x, y - 334, 30, { weight: 700 });
      text("what it costs.", x, y - 296, 30, { weight: 700 });
      text("If I’m not sure what it is, a picture of", x, y - 246, 18, { room: view.W - 60 });
      text("it may be sent to Claude, with anything", x, y - 220, 18, { room: view.W - 60 });
      text("that shows on its screen.", x, y - 194, 18);
      text("For passengers, not for drivers.", x, y - 154, 18, { weight: 600 });
      mainButton("start", "Turn on the camera", x - 4, y - 118, view.W - 64, 62, GREEN, WHITE, 3 + seed);
    }

    if (name === "closer") text("Taking a closer look", 0, 142, 19, { weight: 600, align: "center" });

    if (name === "thanks") {
      text("Thank you. Someone", 0, 122, 19, { weight: 600, align: "center" });
      text("will check this one.", 0, 148, 19, { weight: 600, align: "center" });
    }

    if (name === "price") {
      const l = letters();
      const top = priceTop();
      const room = pose("price").w - 34;
      const done = writing ? clamp((t - writing.at) / writing.for, 0, 1) : 1;
      ctx.save();
      ctx.translate(0, top);
      const tip = write(ctx, l, { fill: ink(GREEN, 0.18), w: isRange() ? 6 : 10.5, seed, to: done });
      ctx.restore();
      const flourish = writing ? clamp((t - writing.at - writing.for - 60) / 170, 0, 1) : 1;
      let y = top + l.high + 14;
      const half = l.wide / 2;
      stroke(ctx, trace(`M${-half * 0.8} ${y + 2} C${-half * 0.2} ${y - 4} ${half * 0.5} ${y - 3} ${half * 0.92} ${y - 1}`), {
        w: 4.4, fill: ink(GREEN), seed: seed + 60, wobble: 0.8, to: flourish,
      });
      y += 34;
      text(found.name, 0, y, 19, { weight: 700, align: "center", room });
      y += 25;
      if (hasVersions()) {
        text(`${found.kind}. ${found.depends}`, 0, y, 17, { align: "center", room });
        const wide = room / found.versions.length;
        found.versions.forEach((version, i) => {
          ringed(`version${i}`, version.label, (i - (found.versions.length - 1) / 2) * wide, y + 42, wide - 10, 48, seed + i * 7 + 20);
        });
      } else {
        text(found.kind, 0, y, 17, { align: "center" });
      }
      const say = found.corrected ? "Thanks for the fix" : "See details";
      const wide = text(say, 0, pose("price").h - 22 - 24, 17, { align: "center", weight: 600 });
      if (!found.corrected) underline(-wide / 2, pose("price").h - 22 - 17, wide, seed + 80);
      if (done < 1) return [tip[0], tip[1] + top];
    }

    if (name === "details") {
      const p = pose("details");
      const x = -p.w / 2 + 32;
      text(found.name, x, 72, 25, { weight: 700, room: p.w - 60 });
      found.details.forEach((row, i) => {
        const y = 98 + i * 134;
        const l = lettering(row.price, 44, 210);
        ctx.save();
        ctx.translate(x + l.wide / 2, y + (44 - l.high) / 2);
        write(ctx, l, { fill: ink(GREEN, 0.18), w: 5.2, seed: seed + i * 30 });
        ctx.restore();
        text(row.kind, x + l.wide + 14, y + 36, 22);
        const wide = text(`From ${row.from}`, x, y + 74, 17, { weight: 600 });
        underline(x, y + 81, wide, seed + 90 + i);
        text(`Checked ${row.date}`, x, y + 102, 17);
      });
      const y = p.h - p.top - 54;
      ringed("wrong", "Not right?", -p.w * 0.22, y, 142, 52, seed + 31);
      ringed("turn", "Turn over", p.w * 0.22, y, 142, 52, seed + 37);
    }

    if (name === "fix") {
      const p = pose("fix");
      text("Which one is it?", -p.w / 2 + 32, 76, 25, { weight: 700 });
      [...now.thing.others.map((o) => o.name), "None of these"].forEach((say, i) => {
        const x = -p.w / 2 + 32;
        const y = 126 + i * 66;
        const on = pressed === `other${i}`;
        const ring = [];
        for (let a = 0; a <= 26; a++) ring.push([x + 13 + Math.cos(a * 0.27) * (10 + a * 0.08), y + Math.sin(a * 0.27) * 10.5]);
        stroke(ctx, ring, { w: 3, fill: ink(GREEN), seed: seed + i * 11, wobble: 0.6 });
        if (on) stroke(ctx, [[x + 6, y], [x + 12, y + 7], [x + 24, y - 12]], { w: 5, fill: ink(GREEN), seed });
        text(say, x + 40, y + 7, 20, { weight: 600, room: p.w - 110 });
        if (i < 3) stroke(ctx, [[x, y + 32], [x + p.w * 0.4, y + 34], [x + p.w - 66, y + 32]], { w: 1.8, fill: ink(GREEN), seed: seed + i * 5, wobble: 1 });
      });
    }
    return null;
  }

  function drawPhoto(t) {
    ctx.fillStyle = FLOOR;
    ctx.fillRect(0, 0, view.W, view.H);
    if (now.name === "first") return;
    const since = t - now.at;
    if (photoReady) {
      const [x, y] = toScreen([0, 0]);
      ctx.globalAlpha = before.name === "first" && !calm.matches ? clamp(since / 260, 0, 1) : 1;
      ctx.drawImage(photo, x, y, Photo.w * view.zoom, Photo.h * view.zoom);
      ctx.globalAlpha = 1;
    }
  }

  /** A white line that also shows on white things. */
  function chalk(points, w, seed, to = 1) {
    stroke(ctx, points.map(([x, y]) => [x + 0.7, y + 1.1]), { w: w + 3.4, fill: "rgba(13, 33, 29, 0.55)", seed, wobble: 1.5, to });
    stroke(ctx, points, { w, fill: ink(WHITE, 0.2), seed, wobble: 1.5, to });
  }

  function drawLines(t) {
    if (now.name === "first") return;
    const since = t - now.at;
    const still = calm.matches;
    const looking = now.name === "look";
    if (looking) {
      const first = before.name === "first";
      inView().forEach((thing, i) => {
        const k = still ? 1 : clamp((since - (first ? 260 : 0) - i * (first ? 150 : 40)) / (first ? 520 : 260), 0, 1);
        const on = pressed === thing.id || focused === thing.id;
        chalk(lineAround(thing, 8, 70), on ? 6.5 : 3.8, i * 17 + 2 + boil(t + i * 90), smooth(k));
      });
      if (missed) {
        const ring = [];
        for (let i = 0; i <= 24; i++) ring.push([missed.x + Math.cos(i * 0.28) * (15 + i * 0.1), missed.y + Math.sin(i * 0.28) * 15]);
        chalk(ring, 3, 7 + boil(t), still ? 1 : clamp((t - missed.at) / 220, 0, 1));
      }
      return;
    }
    const arrived = before.name === "look" && !still ? since : 1000;
    const around = lineAround(now.thing, mix(8, 4.5, out(clamp(arrived / 160, 0, 1))));
    ctx.beginPath();
    ctx.rect(0, 0, view.W, view.H);
    const edge = rounded(now.thing).map((p) => toScreen(p));
    edge.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    // Darker, not greyer: the photo keeps its own colours.
    ctx.globalCompositeOperation = "multiply";
    ctx.globalAlpha = clamp(arrived / 180, 0, 1);
    ctx.fillStyle = "#7d7a80";
    ctx.fill("evenodd");
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    if (arrived < 130) {
      ctx.globalAlpha = 1 - arrived / 130;
      for (const thing of inView()) if (thing !== now.thing) chalk(lineAround(thing, 8), 3.8, 2);
      ctx.globalAlpha = 1;
    }
    chalk(around, 5.4, 4 + boil(t));
  }

  /** The tag's words when it is far away, on a patch so they can be read on anything. */
  function drawHint(t) {
    if (now.name !== "look") return;
    const since = t - now.at;
    const wait = calm.matches ? 0 : before.name === "first" ? 700 : 300;
    if (since < wait) return;
    const lines = missed ? ["Move a bit closer", "to one thing"] : ["Tap a thing to", "see its price"];
    ctx.font = "600 17px Shantell, sans-serif";
    const wide = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 40;
    const right = view.W - 122;
    const k = calm.matches ? 1 : clamp((since - wait) / 260, 0, 1);
    patch(ctx, right - wide, view.B - 76, wide, 58, { color: GREEN, dpr: view.dpr, seed: 12, to: k });
    if (k < 1) return;
    lines.forEach((l, i) => text(l, right - 20, view.B - 52 + i * 22, 17, { weight: 600, color: WHITE, align: "right" }));
  }

  const onPhoto = () => ["price", "closer", "thanks"].includes(now.name);
  const again = () => ({ x: view.W - 192, y: view.B - 78, w: 178, h: 54 });

  let gaze = [0, 0];
  let gazedAt = 0;

  /** Where the tag looks, and how it feels about it. */
  function feeling(t, p, tip) {
    const since = t - now.at;
    let mood = "calm";
    let aim = null; // A point on the screen. Without one it looks at you.
    if (now.name === "look") {
      const seen = inView();
      if (missed) aim = [missed.x, missed.y];
      else if (seen.length && !calm.matches) aim = toScreen(middle(seen[Math.floor(cam.clock / 1500) % seen.length].shape));
      if (missed) mood = "curious";
    } else if (now.name === "closer") {
      mood = "curious";
      aim = string && string.end;
    } else if (now.name === "thanks") {
      mood = since < 1600 ? "happy" : "calm";
    } else if (now.name === "price" && writing) {
      const after = t - writing.at - writing.for;
      if (tip) {
        mood = "busy";
        aim = [p.x + tip[0], p.y + tip[1]];
      } else if (after > 200 && after < 1500) {
        mood = "happy";
      } else if (after >= 1500) {
        aim = string && string.end;
      }
    }
    let to = [0, 0];
    if (aim) {
      const dx = aim[0] - p.x;
      const dy = aim[1] - p.y - p.faceY;
      const d = Math.hypot(dx, dy) || 1;
      const k = Math.min(1, d / 70) / d;
      to = [dx * k, dy * k];
    }
    const k = calm.matches ? 1 : 1 - Math.exp(-(t - gazedAt) / 70);
    gazedAt = t;
    gaze = [mix(gaze[0], to[0], k), mix(gaze[1], to[1], k)];
    return { look: gaze, mood };
  }

  /** 1 when the eyes are shut. */
  function blinking(t) {
    if (calm.matches) return 0;
    const turn = Math.floor(t / 3300);
    const start = 900 + 1500 * Math.abs(hash(turn, 90));
    const k = (t % 3300) - start;
    return k > 0 && k < 150 ? Math.sin((k / 150) * Math.PI) : 0;
  }

  function drawTag(t) {
    const p = place(t);
    const seed = boil(t) * 101 + 5;
    const { dpr } = view;
    const behind = p.flip < 0.5;
    const name = behind ? before.name : now.name;
    const target = behind ? move.from : move.to;
    const grow = p.w / (target.w || p.w);
    const fold = move.flip ? Math.max(0.03, Math.abs(Math.cos(p.flip * Math.PI))) : 1;
    const back = BACK.has(name);

    if (now.name === "first") {
      const w = 5;
      stroke(ctx, [[p.x + 14, -10], [p.x + 5, p.y * 0.4], [p.x, p.y]], { w, fill: ink(WHITE, 0.2), seed, wobble: 1 });
    } else if (string) {
      if (!calm.matches) {
        const steps = clamp(Math.round((t - string.last) / 8), 0, 8);
        for (let i = 0; i < steps; i++) pull([p.x, p.y]);
        if (steps) string.last = t;
      }
      const [x, y] = string.end;
      // Hanging, the string has some slack. When the tag stands above the thing, it is pulled straight.
      const line = y < move.to.y ? string.nodes.map((n) => [n[0], n[1]]) : [[p.x, p.y], [x, y]];
      line[0] = [p.x, p.y];
      chalk(line, 3.2, seed);
      const knot = [];
      for (let i = 0; i <= 14; i++) knot.push([x + Math.cos(i / 2) * 5, y + Math.sin(i / 2) * 4.4]);
      chalk(knot, 3, seed + 2);
    }

    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.turn);
    ctx.scale(fold, 1);
    if (p.w < view.W) Tag.shadow(ctx, p, dpr, 9);

    // The pencil lives behind its ear. While it writes, it comes to the front.
    const small = clamp(p.w / 180, 0.55, 1);
    const rest = [p.w / 2 - p.cut * 0.66, -p.top + p.cut * 0.62];
    const restAngle = -1.02;
    const wrote = writing ? t - writing.at - writing.for : 1e9;
    const busy = writing && wrote < 300;
    if (!busy && now.name !== "first" && !back) Tag.pencil(ctx, rest[0], rest[1], restAngle, small, dpr, seed);

    Tag.paper(ctx, p, dpr, seed);
    if (now.name === "first" || string) Tag.loop(ctx, p, dpr, seed);
    else Tag.curl(ctx, p, dpr, seed, calm.matches ? 0 : noise(t / 700, 14));

    let tip = null;
    ctx.save();
    ctx.scale(grow, grow);
    if (name !== "look") tip = contents(name, t, seed);
    ctx.restore();
    if (now.name === "look" && before.name === "first" && t - now.at < 150 && !calm.matches) {
      ctx.save();
      ctx.scale(p.w / move.from.w, p.w / move.from.w);
      ctx.globalAlpha = 1 - (t - now.at) / 150;
      contents("first", t, seed);
      ctx.restore();
    }

    if (!back) {
      const { look, mood } = feeling(t, p, tip);
      const lens = now.name === "closer" ? (calm.matches ? 1 : over(clamp((t - now.at - 180) / 260, 0, 1))) : 0;
      ctx.save();
      ctx.translate(0, p.faceY);
      ctx.scale(p.face, p.face);
      Tag.face(ctx, { look, mood, blink: blinking(t), lens }, dpr, seed);
      ctx.restore();
    }

    if (busy) {
      // From behind the ear to the paper, along the number, and back again.
      const l = letters();
      const top = priceTop();
      const start = [l.lines[0][0][0], l.lines[0][0][1] + top];
      const lastLine = l.lines[l.lines.length - 1];
      const end = [lastLine[lastLine.length - 1][0], lastLine[lastLine.length - 1][1] + top];
      let at = tip || end;
      let lean = -0.72 + 0.12 * Math.sin(t / 26);
      if (t < writing.at) {
        const k = smooth(clamp((t - now.at) / (writing.at - now.at), 0, 1));
        at = [mix(rest[0], start[0], k), mix(rest[1], start[1], k)];
      } else if (!tip) {
        const k = smooth(clamp(wrote / 300, 0, 1));
        at = [mix(end[0], rest[0] + 12, k) + Math.sin(k * Math.PI) * 44, mix(end[1], rest[1] - 22, k)];
        lean = mix(-0.72, restAngle, k);
      }
      Tag.pencil(ctx, at[0], at[1], lean, small, dpr, seed);
    }
    ctx.restore();

    if (onPhoto()) {
      const b = again();
      mainButton("again", "Keep looking", b.x, b.y, b.w, b.h, WHITE, GREEN, 21);
    }
  }

  function draw(t) {
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    drawPhoto(t);
    drawLines(t);
    drawHint(t);
    drawTag(t);
  }

  // ----------------------------------------------------------------- touching

  function look() {
    go("look", { thing: null });
  }

  function open(thing) {
    const next = { name: thing.name, kind: thing.kind, price: thing.price, versions: thing.versions, depends: thing.depends, details: thing.details };
    if (thing.unsure) go("closer", { thing, found: next });
    else go("price", { thing, found: next, write: true });
  }

  const says = {
    first: () => "Point your camera at things. Tap one to see what it costs. If I’m not sure what it is, a picture of it may be sent to Claude, with anything that shows on its screen. For passengers, not for drivers.",
    look: () => "Tap a thing to see its price.",
    closer: () => "Taking a closer look.",
    price: () => `${found.name}, ${found.price}. ${found.kind}. ${hasVersions() ? found.depends : ""}`,
    details: () => `${found.name}. ${found.details.map((d) => `${d.price} ${d.kind}, from ${d.from}, checked ${d.date}.`).join(" ")}`,
    fix: () => "Which one is it?",
    thanks: () => "Thank you. Someone will check this one.",
  };

  /** The real buttons for this moment, at the places where the drawing shows them. */
  function buttons() {
    const p = move.to;
    const list = [];
    const onTag = (id, label, x, y, w, h, tap, url) => list.push({ id, label, x: p.x + x - w / 2, y: p.y + y - h / 2, w, h, tap, url });
    if (now.name === "first") list.push({ id: "start", label: "Turn on the camera", x: 32, y: p.y + view.B - 206, w: view.W - 64, h: 62, tap: look });
    if (now.name === "look") {
      for (const thing of inView()) {
        const b = boxOf(thing);
        list.push({ id: thing.id, label: `Price of the ${thing.id}`, x: b.left, y: b.top, w: b.right - b.left, h: b.bottom - b.top, tap: () => open(thing), thing: true });
      }
    }
    if (now.name === "price") {
      if (!found.corrected) onTag("details", "See details", 0, p.h / 2 - p.top, p.w, p.h, () => go("details"));
      if (hasVersions()) {
        const wide = (p.w - 34) / found.versions.length;
        const y = priceTop() + letters().high + 14 + 34 + 25 + 42;
        found.versions.forEach((version, i) => {
          onTag(`version${i}`, `${version.label}, ${version.price}`, (i - (found.versions.length - 1) / 2) * wide, y, wide - 4, 50, () => {
            go("price", { found: { ...found, name: version.name, price: version.price, versions: null, details: found.details.map((d) => ({ ...d, price: version.price })) }, write: true });
          });
        });
      }
    }
    if (now.name === "details") {
      found.details.forEach((row, i) => onTag(`source${i}`, `From ${row.from}`, -16, 98 + i * 134 + 70, p.w - 64, 50, null, row.url));
      const y = p.h - p.top - 54;
      onTag("wrong", "Not right?", -p.w * 0.22, y, 146, 56, () => go("fix"));
      onTag("turn", "Turn over", p.w * 0.22, y, 146, 56, () => go("price"));
    }
    if (now.name === "fix") {
      now.thing.others.forEach((other, i) => {
        onTag(`other${i}`, other.name, 0, 126 + i * 66, p.w - 50, 62, () => go("price", { found: { ...other, corrected: true }, write: true }));
      });
      onTag(`other${now.thing.others.length}`, "None of these", 0, 126 + now.thing.others.length * 66, p.w - 50, 62, () => go("thanks"));
    }
    if (onPhoto()) list.push({ id: "again", label: "Keep looking", ...again(), tap: look });
    return list;
  }

  function rebuild() {
    const hadFocus = targets.contains(document.activeElement);
    focused = null;
    targets.replaceChildren(...buttons().map((b) => {
      const el = document.createElement(b.url ? "a" : "button");
      if (b.url) Object.assign(el, { href: b.url, target: "_blank", rel: "noopener" });
      else el.type = "button";
      el.setAttribute("aria-label", b.label);
      if (b.thing) el.className = "thing";
      const s = view.scale;
      // However small the screen makes the drawing, a finger still needs 44 points.
      const w = Math.max(44, b.w * s);
      const h = Math.max(44, b.h * s);
      Object.assign(el.style, { left: `${(b.x + b.w / 2) * s - w / 2}px`, top: `${(b.y + b.h / 2) * s - h / 2}px`, width: `${w}px`, height: `${h}px` });
      if (b.tap) el.addEventListener("click", b.tap);
      const press = (id) => () => {
        pressed = id;
        dirty = true;
      };
      el.addEventListener("pointerdown", press(b.id));
      for (const kind of ["pointerup", "pointercancel", "pointerleave"]) el.addEventListener(kind, press(null));
      if (b.thing) {
        el.addEventListener("focus", () => {
          focused = b.id;
          dirty = true;
        });
        el.addEventListener("blur", () => {
          focused = null;
          dirty = true;
        });
      }
      return el;
    }));
    words.textContent = says[now.name]();
    if (hadFocus) words.focus({ preventScroll: true });
  }

  let finger = null;

  canvas.addEventListener("pointerdown", (e) => {
    const x = e.offsetX / view.scale;
    const y = e.offsetY / view.scale;
    finger = { id: e.pointerId, x, y, last: x, moved: false };
    cam.speed = 0;
    if (now.name === "look") {
      const thing = hit(x, y);
      pressed = thing && thing.id;
    }
    dirty = true;
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!finger || finger.id !== e.pointerId) return;
    const x = e.offsetX / view.scale;
    const y = e.offsetY / view.scale;
    if (!finger.moved && Math.hypot(x - finger.x, y - finger.y) > 9) {
      finger.moved = true;
      finger.last = x;
      pressed = null;
      missed = null;
      if (now.name === "look") canvas.setPointerCapture(e.pointerId);
    }
    if (finger.moved && now.name === "look") {
      cam.speed = (finger.last - x) / view.zoom;
      cam.x += cam.speed;
      finger.last = x;
      keepInside();
      dirty = true;
    }
  });

  canvas.addEventListener("pointerup", (e) => {
    if (!finger || finger.id !== e.pointerId) return;
    const { moved } = finger;
    finger = null;
    pressed = null;
    dirty = true;
    if (moved) {
      if (now.name === "look") rebuild();
      return;
    }
    const x = e.offsetX / view.scale;
    const y = e.offsetY / view.scale;
    if (now.name === "look") {
      const thing = hit(x, y);
      if (thing) open(thing);
      else missed = { x, y, at: clock() };
    } else if (BACK.has(now.name)) {
      go("price");
    } else if (now.name !== "first") {
      look();
    }
  });

  canvas.addEventListener("pointercancel", () => {
    finger = null;
    pressed = null;
    dirty = true;
  });

  // ------------------------------------------------------------------ running

  function resize() {
    const wide = stage.clientWidth;
    const high = stage.clientHeight;
    const safe = parseFloat(getComputedStyle(stage).paddingBottom) || 0;
    view.scale = clamp(Math.min(wide / 402, high / 660), 0.4, 1.3);
    view.W = wide / view.scale;
    view.H = high / view.scale;
    view.B = view.H - (safe * 0.7) / view.scale;
    const pixels = Math.min(3, window.devicePixelRatio || 1);
    view.dpr = pixels * view.scale;
    canvas.width = Math.round(wide * pixels);
    canvas.height = Math.round(high * pixels);
    view.zoom = Math.max((view.H + 26) / Photo.h, (view.W + 26) / Photo.w);
    keepInside();
    const to = pose(now.name);
    move = { ...move, from: to, to, for: 0, flip: false };
    if (now.thing && string) {
      string = null;
      tie(true);
    }
    rebuild();
    dirty = true;
  }

  let last = 0;
  let lastKey = "";

  function frame() {
    const t = clock();
    const passed = Math.min(60, t - last);
    last = t;
    const looking = now.name === "look";
    if (looking) {
      cam.clock += passed;
      if (!finger && Math.abs(cam.speed) > 0.2 && !calm.matches) {
        cam.x += cam.speed;
        cam.speed *= 0.93;
        if (!keepInside() || Math.abs(cam.speed) <= 0.2) {
          cam.speed = 0;
          rebuild();
        }
      }
      if (missed && t - missed.at > 2600) {
        missed = null;
        dirty = true;
      }
    }
    if (now.name === "closer" && t - now.at > 1700) go("price", { write: true });

    // A tag at rest is redrawn a few times a second, for the lines. The rest of the time the phone can rest too.
    const lively = !calm.matches && (looking || t - now.at < 3000 || blinking(t) > 0);
    const key = lively ? t : boil(t);
    if (dirty || key !== lastKey) {
      dirty = false;
      lastKey = key;
      draw(t);
    }
    requestAnimationFrame(frame);
  }

  photo.onload = () => {
    photoReady = true;
    dirty = true;
  };
  photo.src = Photo.src;
  window.addEventListener("resize", resize);
  calm.addEventListener("change", resize);
  document.fonts.load("700 20px Shantell").then(() => {
    dirty = true;
  });
  document.fonts.load("400 20px Shantell").then(() => {
    dirty = true;
  });
  resize();
  requestAnimationFrame(frame);
})();
