// What happens: the five moments, how the tag hangs, swings and bends, and what a finger does to it.
// It knows nothing about the page. page.js feeds it time and touches, and asks what to show.
(() => {
  "use strict";

  const { W, H, TEAR, HOLE, pages, slips } = globalThis.PriceyPages;
  const Pencil = globalThis.PriceyPencil;
  const HALF = W / 2;
  const LONG = TEAR - HOLE; // from the hole to the torn edge
  const STEP = 1 / 240;
  const GRAVITY = 3900;
  const LINKS = 6;
  const MINI = { half: 22, high: 62, hole: 9 };

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const smooth = (t) => t * t * (3 - 2 * t);
  const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];

  /** A value on a spring: speed in swings, and how fast it comes to rest (1 is without overshoot). */
  const spring = (v, pace, rest) => ({ v, to: v, speed: 0, k: pace * pace, c: 2 * rest * pace });
  function pull(s, dt) {
    s.speed += ((s.to - s.v) * s.k - s.speed * s.c) * dt;
    s.v += s.speed * dt;
  }

  /** The ways a sheet of paper gives: along, across, twisted, at its two lower corners, and as a flutter. */
  const REST = [9, -7, 0, 17, 5, 0];
  const makeBend = (rest) => rest.map((r, i) => spring(r, [17, 24, 20, 23, 25, 34][i], [0.17, 0.3, 0.2, 0.16, 0.16, 0.1][i]));
  function share(i, u, v) {
    if (i === 0) return v * v;
    if (i === 1) return u * u * (0.3 + 0.7 * v);
    if (i === 2) return u * v;
    if (i === 3 || i === 4) {
      const t = Math.max(0, (i === 3 ? u : -u) * 0.8 + v - 1);
      return (t * t) / 0.64;
    }
    return Math.sin(v * 4.6) * v;
  }
  function risen(c, u, v) {
    const r = Math.max(0, u * 0.8 + v - 1), l = Math.max(0, v - 1 - u * 0.8);
    return c[0].v * v * v + c[1].v * u * u * (0.3 + 0.7 * v) + c[2].v * u * v + (c[3].v * r * r + c[4].v * l * l) / 0.64 + c[5].v * Math.sin(v * 4.6) * v;
  }

  /** A closed pencil line around the corner points, by a calm hand that runs a little past its own start. */
  function goAround(points, seed, begin) {
    const n = points.length;
    const base = [];
    for (let i = 0; i < n; i++) {
      const [a, b, c, d] = [-1, 0, 1, 2].map((o) => points[(i + o + n) % n]);
      const parts = Math.max(3, Math.round(Math.hypot(c[0] - b[0], c[1] - b[1]) / 9));
      for (let k = 0; k < parts; k++) {
        const t = k / parts, t2 = t * t, t3 = t2 * t;
        base.push([0, 1].map((q) => {
          const curve = 0.5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t2 + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t3);
          return curve * 0.35 + (b[q] + (c[q] - b[q]) * t) * 0.65;
        }));
      }
    }
    const count = base.length;
    const soft = base.map((_, i) => {
      const sum = [0, 0];
      for (let o = -4; o <= 4; o++) {
        const p = base[(i + o + count) % count];
        sum[0] += p[0] / 9;
        sum[1] += p[1] / 9;
      }
      return sum;
    });
    const random = Pencil.randomFrom(seed);
    const waves = [1, 2, 3, 5].map((f) => [f, random() * 6.28, (0.4 + random() * 0.6) / Math.sqrt(f)]);
    const start = Math.floor(count * begin);
    const over = Math.max(6, Math.round(count * 0.035));
    const out = [];
    for (let i = 0; i < count + over; i++) {
      const j = (start + i) % count;
      const q = soft[(j + 3) % count], r = soft[(j - 3 + count) % count];
      const long = Math.hypot(q[0] - r[0], q[1] - r[1]) || 1;
      const turn = (i / count) * Math.PI * 2;
      const tail = i < over ? 1 - i / over : i > count ? (i - count) / over : 0;
      out.push({
        p: soft[j],
        n: [(q[1] - r[1]) / long, -(q[0] - r[0]) / long],
        wobble: 6 + waves.reduce((sum, [f, phase, size]) => sum + Math.sin(turn * f + phase) * size, 0) * 1.25 + (i < over ? -4 : 7) * tail * tail,
      });
    }
    return { points: out, over: over / out.length };
  }

  globalThis.makePriceyScene = function makePriceyScene({ paper: P, photo: PHOTO, themes, theme: firstTheme, reduced = false }) {
    let width = 402, height = 874, foot = 0, dpr = 3;
    let calm = reduced;
    let now = 0, left = 0, queue = [];
    let mode = "hello";
    let chosen = null; // the id of the thing
    let found = null; // what the tag says about it
    let revision = 0, spoken = "";
    let used = 0; // how many prices this person has seen
    const things = Object.fromEntries(PHOTO.things.map((t) => [t.id, t]));
    const order = PHOTO.things.map((t) => t.id);

    // ---- colours ----
    const paints = themes.map((t) => {
      const c = {};
      for (const [key, value] of Object.entries(t)) if (key !== "id" && key !== "name") c[key] = Array.isArray(value) ? value.map(P.rgb) : P.rgb(value);
      return c;
    });
    let theme = Math.max(0, themes.findIndex((t) => t.id === firstTheme));
    let nextTheme = theme;
    const wallColor = [...paints[theme].wall], wallDark = [...paints[theme].wallShade];

    // ---- the camera picture ----
    const cam = { k: spring(1, 12, 1), x: spring(0, 12, 1), y: spring(0, 12, 1) };
    let sway = 0, pan = 0, dim = 0;
    const loops = {};
    PHOTO.things.forEach((t, i) => {
      const { points, over } = goAround(t.shape, 40 + i * 9, t.begin);
      const long = points.reduce((sum, { p }, k) => (k ? sum + Math.hypot(p[0] - points[k - 1].p[0], p[1] - points[k - 1].p[1]) : 0), 0);
      loops[t.id] = { points, over, long, line: P.makeLine(points), loose: spring(1, 17, 0.42), drawn: 0, fade: 0, press: 0, at: 0, pluck: 0, wave: 0, drawAt: null };
    });
    const ring = P.makeLine(Array.from({ length: 121 }, (_, i) => {
      const a = -2.3 + (i / 114) * Math.PI * 2;
      const p = [Math.cos(a), Math.sin(a)];
      return { p, n: p, wobble: Math.sin(a * 2 + 1) * 0.5 + (i > 112 ? (i - 112) * 0.35 : 0) };
    }));
    const lens = { r: spring(0, 15, 0.62), x: spring(0, 9, 0.9), y: spring(0, 9, 0.9) };

    // ---- the tag ----
    // It hangs from a chain of light points. "hole" and "low" carry its weight and say how it is turned.
    const point = (w) => ({ x: 0, y: 0, z: 0, px: 0, py: 0, pz: 0, w });
    const rope = Array.from({ length: LINKS + 1 }, () => point(1));
    const hole = point(0.07), low = point(0.022);
    const yaw = spring(-0.09, 10.5, 0.24);
    const size = spring(1, 19, 0.86);
    const length = spring(100, 17, 0.95);
    const bend = makeBend(REST);
    let shown = true, turns = 0, flutter = 0;
    let grip = null; // the finger on the tag
    const prints = [null, null];
    const writtenAt = [-99, -99];
    let writing = 0; // until when the pencil is busy
    let tiedAt = 0;
    let through = 0; // how far we are through the hole
    let from = null; // where the tag was when that began
    const wholeMesh = P.sheet({ half: HALF, top: -HOLE, bottom: H - HOLE, columns: 16, rows: 26 });
    const tagMesh = P.sheet({ half: HALF, top: -HOLE, bottom: LONG, columns: 16, rows: 24 });
    const slipMesh = P.sheet({ half: HALF, top: -42, bottom: 42, columns: 16, rows: 8 });
    const wholeForm = { half: HALF, top: 0, bottom: H, cut: 44, holeY: HOLE, hole: 8.5, ring: 18, line: TEAR, dyed: TEAR };
    const tornForm = { ...wholeForm, bottom: TEAR, tornBottom: true, dyed: undefined };
    const slipForm = { half: HALF, top: TEAR, bottom: H, cut: 44, line: TEAR, tornTop: true, dyed: TEAR - 9 };

    // ---- the stub, and the slip it becomes ----
    const tear = { side: 1, p: 0, auto: false, print: null };
    let torn = false;
    const slip = {
      x: spring(0, 10.5, 0.72), y: spring(0, 10.5, 0.72), z: spring(0, 15, 0.42), roll: spring(0, 9, 0.4), s: spring(1, 12, 0.85),
      bend: makeBend([0, -5, 0, 7, 9, 0]), grip: null, says: "start", print: null, at: -99, away: false,
    };

    // ---- the bunch: one small tag for each theme ----
    const minis = themes.map((t, i) => ({
      mesh: P.sheet({ half: MINI.half, top: -MINI.hole, bottom: MINI.high - MINI.hole, columns: 10, rows: 12, margin: 26 }),
      bend: makeBend([2, -2, 0, 4, 2, 0].map((v) => v * (i === 1 ? 0.8 : 1))),
      swing: 0, speed: 0, long: spring(0, 13, 0.6), x: 0, y: 0, vx: 0, open: spring(i === theme ? 1 : 0, 20, 0.9), print: null, yaw: spring(0, 9, 0.2),
    }));
    const miniForm = { half: MINI.half, top: 0, bottom: MINI.high, cut: 9, holeY: MINI.hole, hole: 2.6, ring: 0 };

    // ---- the face ----
    const look = { x: spring(0, 15, 0.8), y: spring(0, 15, 0.8), wide: spring(0, 15, 0.7), open: spring(1, 30, 0.85) };
    let gladUntil = -1, blinkAt = 3.2;
    let finger = null; // where the last touch or the mouse is, and since when

    const later = (seconds, run, wait = false, keep = false) => queue.push({ at: now + seconds, run, wait, keep });
    const cancel = () => (queue = queue.filter((q) => q.keep));
    const chance = () => Math.random() * 2 - 1;

    // ---- places ----
    const near = () => Math.min(1.12, (width - 44) / W, (height - 236) / (H + 10));
    const far = () => Math.min(0.87, (width - 100) / W, (height * 0.55 - 60) / LONG);
    const slipSize = () => (mode === "looking" || mode === "opening" ? 0.8 : mode === "price" || mode === "checking" ? 0.7 : clamp((width - 202) / W, 0.44, 0.62)); // beside the bunch
    const slipTop = () => height - foot - 20 - 84 * slipSize();
    const farHole = () => Math.min(height * 0.37, slipTop() - 26 - LONG * far());
    const nearHole = () => slipTop() - 34 - LONG * near();

    function lookFrame() {
      const k = Math.max((height * PHOTO.zoom) / PHOTO.h, width / PHOTO.w);
      return { k, x: clamp(width / 2 - PHOTO.middle * k + pan, width - PHOTO.w * k + 8, -8), y: -6 };
    }
    function middleOf(id) {
      const xs = things[id].shape.map((p) => p[0]), ys = things[id].shape.map((p) => p[1]);
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 };
    }
    function frameOn(id, close) {
      const c = middleOf(id);
      let k = ((height * 0.7) / PHOTO.h) * things[id].zoom;
      let y = height * things[id].at;
      if (close) {
        const room = nearHole() - HOLE * near() - 26;
        k = Math.min(k, (room * 0.8) / c.h);
        y = room * 0.5;
      }
      k = Math.max(k, width / PHOTO.w + 0.002);
      return { k, x: clamp(width / 2 - c.x * k, width - PHOTO.w * k, 0), y: Math.min(0, y - c.y * k) };
    }
    function goTo(frame, at_once) {
      for (const key of ["k", "x", "y"]) {
        cam[key].to = frame[key];
        if (at_once) Object.assign(cam[key], { v: frame[key], speed: 0 });
      }
    }
    const nowFrame = () => {
      const hand = [Math.sin(sway * 0.83) * 3.6 + Math.sin(sway * 1.9 + 1) * 1.3, Math.sin(sway * 0.67 + 2) * 3 + Math.sin(sway * 2.3)];
      return { k: cam.k.v, x: cam.x.v + hand[0], y: cam.y.v + hand[1] };
    };
    const onScreen = (p, f = nowFrame()) => [p[0] * f.k + f.x, p[1] * f.k + f.y];
    function spot(loop, i, f, loose = loop.loose.v) {
      const { p, n, wobble } = loop.points[i];
      const [x, y] = onScreen(p, f);
      const out = 3 + loose * wobble;
      return [x + n[0] * out, y + n[1] * out];
    }
    /** The tag is tied to the lowest spot of the line, near the middle of the screen. */
    function tie(frame) {
      const loop = loops[chosen];
      const a = Math.ceil(loop.points.length * loop.over * 1.2);
      let best = -Infinity;
      for (let i = a; i < loop.points.length - a; i++) {
        const [x, y] = spot(loop, i, frame, 0.1);
        const score = y - Math.abs(x - width / 2) * 5;
        if (score > best) [best, tiedAt] = [score, i];
      }
    }
    const anchor = (f) => (chosen ? spot(loops[chosen], tiedAt, f) : [width / 2, -40]);

    // ---- prints ----
    // Writing a page and handing it to the graphics chip are two steps, so they can be done in two frames.
    function draft(page) {
      const s = page.big ? near() : far();
      const high = page.high || TEAR;
      return { page, high, made: Pencil.print(page.items, { wide: W, high, scale: Math.min(3.3, s * dpr * 1.08) }) };
    }
    const develop = ({ page, high, made }) => ({ page, ...P.print(made, { wide: W, high }) });
    const make = (page) => develop(draft(page));
    // While you look around, the prices of what is on screen are written ahead, one at a time.
    // The tap itself then has nothing heavy to do.
    const ahead = new Map();
    const firstPage = (thing) => pages.price(thing, thing.versions ? 0.06 : 0.1);
    function prepare(id) {
      if (mode !== "looking" || ahead.has(id)) return;
      const page = draft(firstPage(things[id]));
      later(0.03, () => ahead.set(id, develop(page)));
    }
    /** The back is written while you read the front. */
    function writeBack(wait) {
      later(wait, () => {
        const page = draft(backPage());
        later(0.03, () => put(page.page, 1 - up(), now, develop(page)));
      });
    }
    const backPage = () => ({ ...pages.details(found), big: true, fresh: false, of: found });
    const up = () => ((turns % 2) + 2) % 2;
    function putFirst(id) {
      const made = ahead.get(id) || make(firstPage(things[id]));
      ahead.delete(id);
      put(made.page, 0, now, made);
      return made.page;
    }
    function put(page, side = up(), at = now, made = null) {
      if (!made && page.of && prints[side] && prints[side].page.of === page.of) return; // It is already there.
      made = made || make(page);
      P.forget(prints[side]);
      prints[side] = made;
      writtenAt[side] = page.fresh === false ? -99 : at;
      writing = Math.max(writing, at + 1.5);
      revision++;
    }
    const priceTime = (side) => (calm ? 99 : now - writtenAt[side]);
    function lettering(name) {
      const text = slips[name];
      const two = text.text.includes("\n");
      const item = { tag: text.act ? "button" : "p", bold: true, centre: true, x: HALF, y: two ? 467 : 482, leading: 27, long: 0.3, at: name === "start" ? undefined : 0.05, fit: true, ...text };
      return P.print(Pencil.print([item], { wide: W, high: 84, top: TEAR, scale: Math.min(3, dpr) }), { wide: W, high: 84, top: TEAR });
    }
    function write(name) {
      if (slip.says === name && slip.print) return;
      slip.says = name;
      if (slip.print !== tear.print) P.forget(slip.print); // The torn stub still shares the print of the tag.
      slip.print = ahead.get(name) || lettering(name);
      ahead.delete(name);
      slip.at = now;
      writing = Math.max(writing, now + 0.6);
      revision++;
    }

    // ---- how it hangs ----
    function drift(b, dt, drag, dragZ) {
      const vx = (b.x - b.px) * drag, vy = (b.y - b.py) * drag, vz = (b.z - b.pz) * dragZ;
      b.px = b.x;
      b.py = b.y;
      b.pz = b.z;
      b.x += vx;
      b.y += vy + GRAVITY * dt * dt;
      b.z += vz;
    }
    function hold(a, b, distance, slack) {
      const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6;
      if (slack && d <= distance) return;
      const k = (d - distance) / d / (a.w + b.w);
      a.x += dx * k * a.w;
      a.y += dy * k * a.w;
      a.z += dz * k * a.w;
      b.x -= dx * k * b.w;
      b.y -= dy * k * b.w;
      b.z -= dz * k * b.w;
    }
    const knotGap = () => 56 * size.v;
    const weightAt = () => 245 * size.v;
    const tagLong = () => (torn ? LONG : H - HOLE);
    const restYaw = () => turns * Math.PI - (mode === "price" || mode === "checking" ? 0.13 : 0.07);

    function pose() {
      let a = low.x - hole.x, b = low.y - hole.y, c = low.z - hole.z;
      const d = Math.sqrt(a * a + b * b + c * c) || 1;
      a /= d;
      b /= d;
      c /= d;
      const e = Math.hypot(a, b) || 1;
      const X0 = [b / e, -a / e, 0];
      const Z0 = [X0[1] * c, -X0[0] * c, X0[0] * b - X0[1] * a];
      const cos = Math.cos(yaw.v), sin = Math.sin(yaw.v);
      const X = [0, 1, 2].map((i) => X0[i] * cos - Z0[i] * sin);
      const N = [0, 1, 2].map((i) => Z0[i] * cos + X0[i] * sin);
      return { o: [hole.x, hole.y, hole.z], X, Y: [a, b, c], N, s: size.v };
    }
    function project([x, y, z]) {
      const w = Math.max(0.2, (P.LENS - z) / P.LENS);
      return [width / 2 + (x - width / 2) / w, height * 0.42 + (y - height * 0.42) / w];
    }
    const tagBend = (x, y) => risen(bend, x / HALF, y / LONG);
    const facing = (p) => p.N[0] * (width / 2 - p.o[0]) + p.N[1] * (height * 0.42 - p.o[1]) + p.N[2] * (P.LENS - p.o[2]) > 0;

    /** Which spot of the tag is under a spot of the screen, in units around the hole. */
    function under(x, y) {
      const p = pose();
      const a = project(p.o), b = project(add(p.o, p.X, 100 * p.s)), c = project(add(p.o, p.Y, 250 * p.s));
      const ux = (b[0] - a[0]) / 100, uy = (b[1] - a[1]) / 100, vx = (c[0] - a[0]) / 250, vy = (c[1] - a[1]) / 250;
      const det = ux * vy - uy * vx;
      if (Math.abs(det) < 0.05 * p.s * p.s) return null;
      const dx = x - a[0], dy = y - a[1];
      return { x: (dx * vy - dy * vx) / det, y: (dy * ux - dx * uy) / det, front: facing(p) };
    }
    function onTag(x, y) {
      if (!shown || mode === "opening" || mode === "looking") return null;
      const at = under(x, y);
      if (!at || Math.abs(at.x) > HALF + 6 || at.y < -HOLE - 6 || at.y > tagLong() + 6) return null;
      return at;
    }

    /** A push into the sheet at one spot. Where it lands decides how the tag swings, twists and bends. */
    function poke(at, force) {
      const u = clamp(at.x / HALF, -1, 1), v = clamp(at.y / LONG, -0.1, 1.2);
      const cos = Math.cos(yaw.v) > 0 ? 1 : -1;
      low.pz += force * 620 * (0.25 + 0.75 * v) * STEP;
      hole.pz += force * 90 * STEP;
      low.px += force * (chance() * 70 - u * cos * 90) * STEP;
      hole.py -= force * 60 * STEP * (0.6 + 0.4 * Math.random());
      yaw.speed += force * u * cos * (4.4 + Math.random() * 1.4);
      bend.forEach((b, i) => (b.speed -= cos * force * share(i, u, v) * [420, 260, 420, 620, 620, 240][i] * (0.85 + Math.random() * 0.3)));
    }

    function hang(dt) {
      const [ax, ay] = anchor();
      const vx = (hole.x - hole.px + low.x - low.px) / 2 / dt, vy = (hole.y - hole.py + low.y - low.py) / 2 / dt;
      const vLow = [(low.x - low.px) / dt, (low.y - low.py) / dt, (low.z - low.pz) / dt];
      const jerkY = hole.y - hole.py, jerkX = hole.x - hole.px;
      for (const b of rope) drift(b, dt, 1 - 6 * dt, 1 - 6 * dt);
      const drag = grip ? 7 : 1.9;
      for (const b of [hole, low]) drift(b, dt, 1 - drag * dt, 1 - (grip ? 7 : 3.4) * dt);
      const p = pose();

      yaw.to = restYaw();
      if (grip) {
        const dx = grip.x - grip.x0;
        // Sideways turns the tag over, the way you sweep a hanging sign around. It also comes along a little.
        const turn = dx / (W * size.v * 0.62);
        yaw.to += clamp(turn * 1.57, -3.1, 3.1);
        yaw.speed *= 1 - 9 * dt;
        const tx = grip.x0 + dx * 0.45, ty = grip.y;
        const lift = grip.moved ? 34 : -12;
        const spotX = grip.ux * Math.cos(yaw.v) * size.v;
        const l = weightAt();
        // The grabbed spot, seen from the hole, as a turn and a stretch of the line from "hole" to "low".
        const qr = (grip.uy * size.v) / l, qi = -spotX / l;
        const lx = low.x - hole.x, ly = low.y - hole.y;
        const gx = hole.x + lx * qr - ly * qi, gy = hole.y + lx * qi + ly * qr;
        const ex = clamp(tx - gx, -90, 90), ey = clamp(ty - gy, -90, 90);
        const hr = 1 - qr, hi = -qi;
        const wh = 0.07, wl = 0.022;
        const m = (wh * (hr * hr + hi * hi) + wl * (qr * qr + qi * qi)) || 1;
        const k = 0.16;
        hole.x += (k * wh * (ex * hr + ey * hi)) / m;
        hole.y += (k * wh * (ey * hr - ex * hi)) / m;
        low.x += (k * wl * (ex * qr + ey * qi)) / m;
        low.y += (k * wl * (ey * qr - ex * qi)) / m;
        low.z += (lift * clamp(qr, 0.2, 1.3) - low.z) * 14 * dt;
        const u = clamp(grip.ux / HALF, -1, 1), v = clamp(grip.uy / LONG, 0, 1.1), cos = Math.cos(yaw.v);
        // Held between two fingers, it bends towards you where you hold it, and buckles when you push it up.
        const pinch = (grip.moved ? 1 : -0.35) * cos;
        const buckle = clamp((grip.y0 - grip.y) * 0.25, 0, 60) * cos;
        bend.forEach((b, i) => (b.to = b.rest + pinch * share(i, u, v) * [26, 10, 34, 46, 46, 0][i] + (i === 0 ? -buckle : 0)));
      } else {
        for (const b of bend) b.to = b.rest;
      }
      const link = Math.max(0.5, length.v / LINKS);
      const gap = knotGap(), l = weightAt();
      for (let i = 0; i < 12; i++) {
        rope[0].x = ax;
        rope[0].y = ay;
        rope[0].z = 0;
        for (let j = 0; j < LINKS; j++) hold(rope[j], rope[j + 1], link, true);
        hold(rope[LINKS], hole, gap, true);
        hold(hole, low, l, false);
      }
      // Air: a thin sheet gives way when it is moved, and flutters when it is fast.
      const against = clamp((vLow[0] * p.N[0] + vLow[1] * p.N[1] + vLow[2] * p.N[2]) / 1000, -1.6, 1.6);
      bend[0].speed -= against * bend[0].k * 34 * dt;
      bend[3].speed -= against * bend[3].k * 20 * dt;
      bend[4].speed -= against * bend[4].k * 20 * dt;
      const speed = Math.min(1.5, Math.hypot(vx, vy) / 1100);
      flutter += (20 + speed * 26) * dt;
      bend[5].speed += Math.sin(flutter) * speed * bend[5].k * 7 * dt;
      bend[2].speed += Math.sin(flutter * 0.61 + 1) * speed * bend[2].k * 9 * dt;
      // A jerk on the twine shakes the sheet. A sideways one twists it.
      const jy = hole.y - hole.py - jerkY, jx = hole.x - hole.px - jerkX;
      bend[0].speed += clamp(jy * 46, -34, 34);
      bend[1].speed += clamp(jy * 20, -16, 16);
      yaw.speed += clamp(jx * 1.5, -0.3, 0.3);
      for (const b of bend) {
        pull(b, dt);
        b.v = clamp(b.v, -95, 95);
      }
    }
    bend.forEach((b) => (b.rest = b.to));
    slip.bend.forEach((b) => (b.rest = b.to));

    function place(x, y) {
      const [ax, ay] = anchor();
      length.v = length.to = Math.max(6, y - ay - knotGap());
      length.speed = 0;
      rope.forEach((b, i) => Object.assign(b, { x: ax, px: ax, y: ay + (length.v * i) / LINKS, z: 0, pz: 0 }, { py: ay + (length.v * i) / LINKS }));
      Object.assign(hole, { x, px: x, y, py: y, z: 0, pz: 0 });
      Object.assign(low, { x, px: x, y: y + weightAt(), py: y + weightAt(), z: 0, pz: 0 });
    }
    function hangAt(frame, y) {
      const [, ay] = anchor(frame);
      length.to = Math.max(8, y - ay - 56 * size.to);
    }

    // ---- the moments ----
    const home = (id) => slips[id];
    function slipHome() {
      const s = slipSize();
      const beside = mode === "details" || mode === "wrong" || mode === "thanks";
      slip.s.to = s;
      slip.x.to = beside ? 20 + HALF * s : width / 2;
      slip.y.to = height - foot - 20 - 42 * s + (slip.away ? 170 : 0);
      slip.roll.to = beside ? -0.012 : -0.022;
      slip.z.to = 0;
      const bunch = mode === "hello" || mode === "details" || mode === "wrong";
      minis.forEach((m, i) => {
        const deep = mode === "hello" ? [44, 34, 50][i] : [30, 22, 36][i];
        m.long.to = bunch ? deep : -MINI.high - 30;
      });
    }

    function letGo(finger_) {
      // The stub comes off: the tag is lighter now and jumps, and the stub is a thing of its own.
      if (torn) return;
      const p = stubPose();
      Object.assign(slip.x, { v: p.o[0], speed: 0 });
      Object.assign(slip.y, { v: p.o[1], speed: 160 });
      Object.assign(slip.z, { v: p.o[2] + 12, speed: 0 });
      Object.assign(slip.s, { v: size.v, speed: 0 });
      const roll = Math.atan2(p.X[1], p.X[0]);
      Object.assign(slip.roll, { v: roll, speed: tear.side * 1.6 });
      slip.bend.forEach((b, i) => (b.speed += chance() * [60, 90, 120, 200, 200, 60][i]));
      slip.print = tear.print;
      torn = true;
      if (finger_) slip.grip = { x: finger_.x, y: finger_.y, ox: finger_.x - p.o[0], oy: finger_.y - p.o[1], x0: finger_.x, y0: finger_.y, moved: true, speedX: 0 };
      grip = null;
      hole.py += 620 * STEP;
      low.py += 760 * STEP;
      low.pz -= 220 * STEP;
      hole.px += tear.side * 90 * STEP;
      bend[0].speed += 420;
      bend[3].speed += 300;
      bend[4].speed += 260;
      revision++;
      open();
    }
    function open() {
      mode = "opening";
      cancel();
      goTo(lookFrame(), true);
      slip.away = false;
      slipHome();
      later(0.16, () => {
        from = { x: hole.x, y: hole.y, s: size.v };
        through = 0.0001;
      });
      later(0.34, () => write("hint"));
    }
    function goThrough(dt) {
      through = Math.min(1, through + dt / 0.66);
      const t = through, e = t * t * (0.35 + 0.65 * t);
      size.v = size.to = from.s * Math.exp(e * Math.log(95));
      const m = smooth(Math.min(1, t * 1.5));
      hole.x = hole.px = from.x + (width / 2 - from.x) * m;
      hole.y = hole.py = from.y + (height * 0.42 - from.y) * m;
      hole.z = hole.pz = 0;
      low.x = low.px = hole.x;
      low.y = low.py = hole.y + weightAt();
      low.z = low.pz = 0;
      yaw.v += (0 - yaw.v) * 0.05;
      for (const b of bend) b.v *= 0.96;
      if (t >= 1) startLooking(true);
    }

    function startLooking(first) {
      mode = "looking";
      through = 0;
      from = null;
      if (first) {
        shown = false;
        dim = 0;
      }
      write("hint");
      slip.away = !first && used > 1;
      slipHome();
      goTo(lookFrame(), first);
      order.forEach((id, i) => {
        const loop = loops[id];
        loop.loose.to = 1;
        if (first) loop.drawn = 0;
        if (loop.drawn < 1) loop.drawAt = now + (first ? 0 : 0.05) + i * 0.14;
        later((first ? 0.2 : 0.7) + i * 0.1, () => prepare(id));
      });
      spoken = first ? "Tap something to see its price" : "";
      revision++;
    }

    function pick(id, at) {
      if (mode === "opening") startLooking(true);
      if (mode !== "looking") return;
      cancel();
      const thing = things[id];
      chosen = id;
      found = thing;
      const loop = loops[id];
      const f = nowFrame();
      let nearest = 0;
      if (at) {
        let best = Infinity;
        for (let i = 0; i < loop.points.length; i++) {
          const q = spot(loop, i, f);
          const d = Math.hypot(q[0] - at[0], q[1] - at[1]);
          if (d < best) [best, nearest] = [d, i / loop.points.length];
        }
      }
      // The line is plucked where the finger is nearest, and pulls tight.
      Object.assign(loop, { drawn: 1, fade: 1, at: nearest, pluck: 5 + Math.random() * 2, wave: 0 });
      loop.loose.to = 0.1;
      mode = thing.versions ? "checking" : "price";
      const frame = frameOn(id, false);
      tie(frame);
      goTo(frame);

      shown = true;
      turns = 0;
      grip = null;
      size.v = 0.34;
      size.speed = 0;
      size.to = far();
      const [ax, ay] = anchor();
      place(ax, ay + 24);
      length.v = 5;
      // It drops out of the line edge first, away from the finger, and never twice in the same way.
      const off = at ? clamp((at[0] - ax) / 60, -1, 1) : chance();
      const side = Math.abs(off) > 0.15 ? -Math.sign(off) : Math.sign(chance() || 1);
      const push = side * (110 + Math.random() * 110) + clamp((width / 2 - ax) * 1.2, -170, 170);
      for (const b of [hole, low]) {
        b.py -= 1250 * STEP;
        b.px -= push * (b === low ? 1.5 : 1) * STEP;
      }
      low.pz += (120 + Math.random() * 160) * STEP;
      yaw.v = restYaw() - side * 1.25;
      yaw.speed = side * (5 + Math.random() * 3);
      bend.forEach((b, i) => {
        b.v = b.rest + [22, 0, side * 14, 12, 12, 0][i];
        b.speed = chance() * [120, 60, 160, 200, 200, 90][i];
      });
      for (const s of [look.wide, look.x, look.y]) Object.assign(s, { v: 0, to: 0, speed: 0 });
      Object.assign(look.open, { v: 0, to: 0, speed: 0 });
      hangAt(frame, farHole());
      used++;
      slip.away = false;
      slipHome();
      later(0.3, () => write("back"));
      later(thing.versions ? 0.28 : 0.85, () => (look.open.to = 1));
      blinkAt = now + 3.6;
      P.forget(prints[1]);
      prints[1] = null;
      if (thing.versions) check(thing);
      else {
        const page = putFirst(id);
        spoken = page.speak;
        writeBack(1.35);
      }
    }

    /** Not sure: a lens goes over the thing, the tag watches, and only then there is a price. */
    function check(thing) {
      put({ ...pages.looking(thing), big: false }, 0);
      spoken = "Taking a closer look";
      later(0.24, () => {
        const c = lensPath(0);
        Object.assign(lens.x, { v: c[0], to: c[0], speed: 0 });
        Object.assign(lens.y, { v: c[1], to: c[1], speed: 0 });
        lens.r.to = 50;
        look.wide.to = 1;
        lens.since = now;
      });
      later(1.95, () => (lens.r.to = 0));
      later(2.1, () => {
        mode = "price";
        look.wide.to = 0;
        const page = putFirst(chosen);
        spoken = page.speak;
        revision++;
        if (!calm) poke({ x: 40 * chance(), y: 230 }, 0.55);
        writeBack(1.4);
      }, true);
    }
    function lensPath(t) {
      const c = middleOf(chosen);
      const f = { k: cam.k.to, x: cam.x.to, y: cam.y.to };
      const [x, y] = onScreen([c.x, c.y], f);
      const rx = Math.min(c.w * f.k * 0.3, width * 0.3), ry = Math.min(c.h * f.k * 0.22, 60);
      return [clamp(x + Math.sin(t * 2.5 - 1.1) * rx, 46, width - 46), Math.max(52, y + Math.sin(t * 4.1 + 0.6) * ry)];
    }

    function priceAgain(changed) {
      const page = pages.price(found, 0.02);
      const side = up();
      put(page, side);
      spoken = page.speak;
      if (changed) writeBack(1.2);
    }
    function choose(i) {
      // The range narrows to one price. Choosing the same one again opens it.
      const base = things[chosen];
      if (found.picked === i) found = base;
      else {
        const [label, price] = base.versions[i];
        found = { ...base, price, to: undefined, picked: i, full: base.full.replace("\n", `\n${label}, `) };
      }
      priceAgain(true);
    }

    /** Turns the tag over. The other side has been written by then. */
    function flip(way = 1) {
      turns += way;
      yaw.speed += way * (2.5 + Math.random());
      bend[2].speed += way * 160;
      bend[0].speed += 130;
    }
    function toDetails(way) {
      if (mode !== "price") return;
      cancel();
      mode = "details";
      flip(way);
      put(backPage());
      const frame = frameOn(chosen, true);
      goTo(frame);
      size.to = near();
      hangAt(frame, nearHole());
      slipHome();
      spoken = "";
    }
    function toPrice(way, fresh) {
      cancel();
      mode = "price";
      flip(way);
      const page = pages.price(found, fresh ? 0.24 : 0);
      put({ ...page, fresh: Boolean(fresh) });
      spoken = page.speak;
      const frame = frameOn(chosen, false);
      goTo(frame);
      size.to = far();
      hangAt(frame, farHole());
      slipHome();
      writeBack(1);
    }
    function toPage(name, page) {
      cancel();
      mode = name;
      flip(1);
      put({ ...page, big: true, fresh: false });
      spoken = page.speak || "";
      slipHome();
    }

    function back() {
      if (mode === "looking" || mode === "hello" || mode === "opening") return;
      cancel();
      lens.r.to = 0;
      look.wide.to = 0;
      grip = null;
      leaving = { from: size.v, t: 0 };
      yaw.speed -= 5;
      const loop = loops[chosen];
      loop.pluck = 4;
      loop.wave = 0;
      startLooking(false);
    }
    let leaving = null;

    function wear(i, way = 1) {
      // Another paper: the tag spins once, and is made of it when it comes around.
      const m = minis[i];
      m.speed += way * (5 + Math.random() * 2);
      minis.forEach((o, k) => {
        o.open.to = k === i ? 1 : 0;
        if (k !== i) o.speed += (k < i ? -1 : 1) * (1.4 + Math.random());
      });
      if (i === nextTheme) {
        gladUntil = now + 0.8;
        return;
      }
      nextTheme = i;
      if (calm) {
        theme = i;
      } else {
        turns += way * 2;
        yaw.speed += way * 7;
        bend[2].speed += way * 200;
        const halfway = () => {
          if (Math.cos(yaw.v - restYaw() + way * Math.PI) > 0.15 || Math.abs(yaw.v - restYaw()) < 3.4) theme = nextTheme;
          else later(STEP, halfway, false, true); // the new paper arrives, whatever is tapped meanwhile
        };
        halfway();
      }
      changed(themes[i].id);
      revision++;
    }
    let changed = () => {};

    function act(name, at) {
      if (!name) return;
      const [verb, which] = name.split(":");
      if (verb === "start" && mode === "hello" && !torn) {
        tear.auto = true;
        tear.side = at && at.x < 0 ? -1 : 1;
      } else if (verb === "back") back();
      else if (verb === "details") toDetails(1);
      else if (verb === "version" && mode === "price") choose(Number(which));
      else if (verb === "wrong" && mode === "details") toPage("wrong", pages.wrong(things[chosen]));
      else if (verb === "none" && mode === "wrong") toPage("thanks", pages.thanks());
      else if (verb === "other" && mode === "wrong") {
        const [label, price, kind] = things[chosen].others[Number(which)];
        found = { name: label, full: label, price, kind, facts: [{ price, kind: kind.toLowerCase(), checked: "Checked December 14", source: "8 listings on Rummagely" }], others: [] };
        toPrice(1, true);
      } else if (verb === "pick") pick(which, at);
      else if (verb === "theme") wear(Number(which));
      afterwards();
    }

    // ---- touch ----
    /** The words on the tag or on the slip that can be tapped, as boxes in units. */
    function boxOf(item, s) {
      const wide = item.reach ? item.reach[0] : Math.max(item.wide + 20, 46 / s);
      const middle = item.y - item.size * 0.35 + ((item.lines.length - 1) * item.leading) / 2;
      const high = Math.max(item.leading * item.lines.length, 46 / s);
      const x = item.centre ? item.x : item.x + item.wide / 2;
      return { x: x - wide / 2, y: middle - high / 2, w: wide, h: high };
    }
    function itemAt(at) {
      const print = prints[at.front ? 0 : 1];
      if (!print) return null;
      const x = HALF + (at.front ? at.x : -at.x), y = at.y + HOLE;
      if (!torn && y > TEAR && at.front) return print.items.find((i) => i.stub);
      let best = null, nearest = Infinity;
      for (const item of print.items) {
        if (!item.act && !item.href) continue;
        const b = boxOf(item, size.v);
        if (x < b.x - 4 || x > b.x + b.w + 4 || y < b.y || y > b.y + b.h) continue;
        const d = Math.abs(y - b.y - b.h / 2) + Math.abs(x - b.x - b.w / 2) * 0.3;
        if (d < nearest) [best, nearest] = [item, d];
      }
      return best;
    }
    function onSlip(x, y) {
      if (!torn) return false;
      const dx = x - slip.x.v, dy = y - slip.y.v, c = Math.cos(slip.roll.v), s = Math.sin(slip.roll.v);
      return Math.abs(dx * c + dy * s) < HALF * slip.s.v + 4 && Math.abs(-dx * s + dy * c) < Math.max(24, 42 * slip.s.v + 3);
    }
    function onMini(x, y) {
      let best = -1, nearest = 30;
      minis.forEach((m, i) => {
        if (m.long.to < 0) return;
        const mx = m.x + Math.sin(m.swing) * 30, my = m.y + 26;
        const d = Math.max(Math.abs(x - mx), Math.abs(y - my) * 0.8);
        if (d < nearest) [best, nearest] = [i, d];
      });
      return best;
    }
    function thingAt(x, y) {
      let best = null, nearest = 20;
      const f = nowFrame();
      for (const id of order) {
        const p = things[id].shape.map((q) => onScreen(q, f));
        let inside = false, gap = Infinity;
        for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
          const [ax, ay] = p[i], [bx, by] = p[j];
          if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
          const k = clamp(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2), 0, 1);
          gap = Math.min(gap, Math.hypot(x - ax - (bx - ax) * k, y - ay - (by - ay) * k));
        }
        if (inside) gap = 0;
        if (gap < nearest) [best, nearest] = [id, gap];
      }
      return best;
    }

    let touch = null;
    function down(x, y) {
      finger = { x, y, at: now, down: true };
      const mini = onMini(x, y);
      const at = onTag(x, y);
      if (mini >= 0) {
        touch = { on: "mini", mini, x0: x, y0: y };
        minis[mini].speed += (x < minis[mini].x ? 1 : -1) * 2.5;
        minis[mini].bend[3].speed -= 60;
      } else if (onSlip(x, y)) {
        touch = { on: "slip" };
        slip.grip = { x, y, ox: x - slip.x.v, oy: y - slip.y.v, x0: x, y0: y, moved: false };
        const u = clamp((x - slip.x.v) / (HALF * slip.s.v), -1, 1);
        slip.z.speed -= 170;
        slip.roll.speed += u * 0.9;
        slip.bend.forEach((b, i) => (b.speed -= share(i, u, 0.6) * [120, 200, 160, 260, 260, 60][i]));
      } else if (at) {
        touch = { on: "tag", at };
        grip = { ux: clamp(at.x, -HALF, HALF), uy: at.y, x, y, x0: x, y0: y, moved: false, began: now, last: x, lastAt: now, speed: 0 };
        if (!calm) poke(at, 0.8);
        if (mode === "hello" && !torn && at.front && at.y + HOLE > TEAR) {
          touch.on = "stub";
          if (!tear.p) tear.side = at.x < 0 ? -1 : 1;
          tear.held = tear.p;
        }
      } else touch = { on: "picture", x0: x, y0: y, pan0: pan, moved: false };
      return touch.on !== "picture" || mode === "looking";
    }
    function drag(x, y) {
      if (finger) Object.assign(finger, { x, y, at: now });
      else finger = { x, y, at: now, down: false };
      if (!touch) return;
      if (grip) {
        const dt = Math.max(0.004, now - grip.lastAt);
        grip.speed += ((x - grip.last) / dt - grip.speed) * 0.4;
        Object.assign(grip, { x, y, last: x, lastAt: now });
        if (Math.hypot(x - grip.x0, y - grip.y0) > 7) grip.moved = true;
        if (touch.on === "stub" && grip.moved) {
          const far_ = Math.hypot(x - grip.x0, Math.max(0, y - grip.y0) * 1.4);
          tear.p = clamp(tear.held + (far_ - 14) / 110, tear.p, 1);
          if (tear.p >= 1) {
            letGo({ x, y });
            touch = { on: "slip" };
          }
        }
      } else if (slip.grip) {
        Object.assign(slip.grip, { x, y });
        if (Math.hypot(x - slip.grip.x0, y - slip.grip.y0) > 7) slip.grip.moved = true;
      } else if (touch.on === "picture" && mode === "looking") {
        if (Math.abs(x - touch.x0) > 8) touch.moved = true;
        if (touch.moved) {
          const f = lookFrame();
          const room = [width - PHOTO.w * f.k + 8 - (width / 2 - PHOTO.middle * f.k), -8 - (width / 2 - PHOTO.middle * f.k)];
          pan = touch.pan0 + x - touch.x0;
          const inside = clamp(pan, room[0], room[1]);
          cam.x.to = width / 2 - PHOTO.middle * f.k + inside + (pan - inside) * 0.3;
          pan = inside;
          cam.x.v += (cam.x.to - cam.x.v) * 0.6;
        }
      } else if (touch.on === "mini" && Math.abs(x - touch.x0) > 8) {
        minis[touch.mini].speed += clamp((x - minis[touch.mini].x) * 0.02, -0.6, 0.6);
      }
    }
    /** Returns a link to follow, if that is what was tapped. */
    function release(x, y, cancelled) {
      const was = touch;
      touch = null;
      if (finger) Object.assign(finger, { down: false, at: now });
      let link = null;
      if (!was) return null;
      if (was.on === "tag" || was.on === "stub") {
        const g = grip;
        grip = null;
        if (g && !g.moved && !cancelled) {
          const item = itemAt(was.at);
          if (!calm) poke(was.at, 0.35);
          if (item && item.href) link = item.href;
          else if (item) act(item.act, was.at);
          else if (mode === "price") toDetails(was.at.x < 0 ? -1 : 1);
          else if (mode === "details" || mode === "wrong" || mode === "thanks") toPrice(was.at.x < 0 ? -1 : 1);
          else gladUntil = now + 0.9;
        } else if (g) {
          const turned = (g.x - g.x0) / (W * size.v * 0.62) + clamp(g.speed / 2600, -0.7, 0.7);
          if (was.on === "tag" && Math.abs(turned) > 0.62) turnedBy(Math.sign(turned));
          else gladUntil = now + 0.7;
          const throwX = clamp(g.speed, -1500, 1500);
          low.px -= throwX * 0.4 * STEP;
          hole.px -= throwX * 0.25 * STEP;
        }
      } else if (was.on === "slip") {
        const g = slip.grip;
        slip.grip = null;
        slipHome();
        if (g && !g.moved && !cancelled) act(home(slip.says).act);
      } else if (was.on === "mini") {
        if (!cancelled) wear(was.mini, x < width * 0.8 ? 1 : -1);
      } else if (was.moved) {
        if (mode === "looking") goTo(lookFrame());
      } else if (!cancelled) {
        if (mode === "opening") startLooking(true);
        else if (mode === "looking") {
          const id = thingAt(x, y);
          if (id) pick(id, [x, y]);
          else {
            slip.away = false;
            slipHome();
            write("closer");
            slip.z.speed += 120;
            slip.roll.speed += chance() * 1.2;
            slip.bend.forEach((b) => (b.speed += chance() * 90));
            spoken = "Move closer, then tap the thing";
          }
        } else if (mode !== "hello") back();
      }
      afterwards();
      return link;
    }
    function turnedBy(way) {
      if (mode === "price") {
        toDetails(way);
      } else if (mode === "details") toPrice(way);
      else if (mode === "wrong" || mode === "thanks") toPrice(way);
      else {
        turns += way;
        revision++;
      }
    }

    // ---- time ----
    function stubPose() {
      const p = pose();
      const hx = -tear.side * HALF;
      const a = tear.side * tear.p * 0.24;
      const cx = -hx, cy = 42;
      const x = hx + cx * Math.cos(a) - cy * Math.sin(a), y = LONG + cx * Math.sin(a) + cy * Math.cos(a);
      const z = tagBend(x, y) + tear.p * 14;
      const X = [0, 1, 2].map((i) => p.X[i] * Math.cos(a) + p.Y[i] * Math.sin(a));
      const Y = [0, 1, 2].map((i) => p.Y[i] * Math.cos(a) - p.X[i] * Math.sin(a));
      return { ...p, X, Y, o: add(add(add(p.o, p.X, x * p.s), p.Y, y * p.s), p.N, z * p.s), x, y, z };
    }

    function moveSlip(dt) {
      const g = slip.grip;
      if (g && (g.moved || mode === "opening")) {
        const tx = g.x - g.ox, ty = g.y - g.oy;
        slip.roll.speed += clamp((tx - slip.x.v) * 0.05, -2, 2) * clamp(-g.oy / 20 + 0.6, -1, 1) * dt * 20;
        for (const [s, to] of [[slip.x, tx], [slip.y, ty]]) {
          s.speed += ((to - s.v) * 900 - s.speed * 46) * dt;
          s.v += s.speed * dt;
        }
        slip.z.to = 26;
        const u = clamp(g.ox / (HALF * slip.s.v), -1, 1);
        slip.bend[1].to = slip.bend[1].rest + 14;
        slip.bend[2].to = slip.bend[2].rest + u * 16;
      } else {
        pull(slip.x, dt);
        pull(slip.y, dt);
        slip.z.to = 0;
        for (const b of slip.bend) b.to = b.rest;
      }
      const speed = Math.min(1.4, Math.hypot(slip.x.speed, slip.y.speed) / 900);
      slip.bend[1].speed -= speed * slip.bend[1].k * 14 * dt;
      slip.bend[5].speed += Math.sin(now * 38) * speed * slip.bend[5].k * 5 * dt;
      for (const s of [slip.z, slip.roll, slip.s, ...slip.bend]) pull(s, dt);
    }

    function moveMinis(dt) {
      const p = pose();
      const y = (torn ? LONG : H - HOLE) - 16;
      minis.forEach((m, i) => {
        const a = add(add(p.o, p.Y, y * p.s), [1, 0, 0], 0);
        // They hang from the twine behind the tag, so they go where its lower edge goes.
        const x = a[0] + (mode === "hello" ? [-54, 0, 54][i] : width - 151 - hole.x + i * 50) + Math.max(0, m.long.v) * Math.sin(m.swing);
        const top = a[1] + m.long.v * Math.cos(m.swing);
        const vx = clamp((x - m.x) / dt, -1500, 1500);
        const pushed = m.x ? clamp((vx - m.vx) / dt, -9000, 9000) : 0;
        m.vx = vx;
        m.x = x;
        m.y = top;
        const reach = Math.max(40, m.long.v + 34);
        m.speed += (-(GRAVITY * 0.55 * Math.sin(m.swing)) / reach - (pushed * 0.12) / reach - m.speed * 1.7) * dt;
        m.swing += m.speed * dt;
        m.yaw.speed += m.speed * 0.6 * dt * 10;
        m.bend[0].speed += Math.abs(m.speed) * 14 * dt;
        for (const s of [m.long, m.open, m.yaw, ...m.bend]) pull(s, dt);
      });
      // They touch each other.
      for (let i = 0; i < minis.length - 1; i++) {
        const a = minis[i], b = minis[i + 1];
        const room = 50 + (Math.sin(b.swing) - Math.sin(a.swing)) * 40;
        if (room < 40) {
          const push = (40 - room) * 0.02;
          const t = (a.speed - b.speed) * 0.5;
          if (t > 0) {
            a.speed -= t * 1.5;
            b.speed += t * 1.5;
          }
          a.swing -= push;
          b.swing += push;
        }
      }
    }

    function watch() {
      // The eyes follow the finger. Without one, they rest on the thing the tag is tied to.
      let x = 0, y = 0;
      if (shown && size.v) {
        const [fx, fy] = [hole.x, hole.y + 45 * size.v];
        let target = null;
        if (finger && (finger.down || now - finger.at < 1.6)) target = [finger.x, finger.y];
        else if (mode === "checking" && lens.r.to) target = [lens.x.v, lens.y.v];
        else if (chosen && mode !== "looking") target = [fx + 14, fy - 160];
        if (target) {
          const dx = target[0] - fx, dy = target[1] - fy, d = Math.hypot(dx, dy) || 1;
          const k = Math.min(1, d / 90) / d;
          x = dx * k * (facing(pose()) ? 1 : -1);
          y = dy * k;
        }
      }
      look.x.to = x;
      look.y.to = y;
    }

    function tick(dt) {
      now += dt;
      if (queue.length) {
        const due = queue.filter((q) => q.at <= now);
        if (due.length) {
          queue = queue.filter((q) => q.at > now);
          due.forEach((q) => q.run());
        }
      }
      if (mode === "looking" && !calm) sway += dt;
      for (const key of ["k", "x", "y"]) pull(cam[key], dt);
      const quiet = mode === "looking" || mode === "opening" || mode === "hello";
      dim += ((quiet ? 0 : 1) - dim) * Math.min(1, dt * 10);
      for (const id of order) {
        const loop = loops[id];
        pull(loop.loose, dt);
        const mine = id === chosen && !quiet;
        const visible = mode === "looking" || mine;
        loop.fade += ((visible ? 1 : 0) - loop.fade) * Math.min(1, dt * 15);
        loop.press += ((mine ? 1 : 0) - loop.press) * Math.min(1, dt * 14);
        if (loop.drawAt !== null && now > loop.drawAt) {
          loop.drawn = Math.min(1, loop.drawn + dt / 0.7);
          if (loop.drawn >= 1) loop.drawAt = null;
        }
        loop.wave += dt * 34;
        loop.pluck *= 1 - dt * 7;
      }
      for (const s of [lens.r, lens.x, lens.y]) pull(s, dt);
      if (lens.r.to) [lens.x.to, lens.y.to] = lensPath(now - lens.since);
      for (let i = 0; i < 3; i++) {
        wallColor[i] += (paints[nextTheme].wall[i] - wallColor[i]) * Math.min(1, dt * 7);
        wallDark[i] += (paints[nextTheme].wallShade[i] - wallDark[i]) * Math.min(1, dt * 7);
      }
      if (shown) {
        if (tear.auto && !torn) {
          tear.p = Math.min(1, tear.p + dt / 0.2);
          bend[0].speed -= 900 * dt;
          low.py -= 500 * dt * STEP;
          if (tear.p >= 1) letGo(null);
        }
        if (through) goThrough(dt);
        else {
          // The faster a sheet turns, the more the air holds it. So it settles soon after it is turned over,
          // and still trembles for a while from a small touch.
          yaw.c = 2 * 10.5 * (0.24 + 0.42 * clamp((Math.abs(yaw.speed) - 1.5) / 5, 0, 1));
          for (const s of [size, length, yaw]) pull(s, dt);
          if (leaving) {
            // It is wound up into the line it came from.
            leaving.t += dt / 0.22;
            const t = Math.min(1, leaving.t);
            size.v = leaving.from + (0.12 - leaving.from) * t * t;
            size.speed = 0;
            length.v *= 1 - 11 * dt;
            length.to = 0;
            if (t >= 1) {
              shown = false;
              leaving = null;
            }
          }
          hang(dt);
        }
        watch();
        for (const s of [look.x, look.y, look.wide, look.open]) pull(s, dt);
        if (!calm && now > blinkAt) {
          if (look.open.to) look.open.speed = -46;
          blinkAt = now + 3.4 + Math.random() * 3.8;
        }
      }
      if (torn) moveSlip(dt);
      if (shown) moveMinis(dt);
    }

    function settle() {
      // With "reduce motion" on, everything is at once where it would come to rest. Only real waiting is waited for.
      const waits = queue.filter((q) => q.wait);
      queue = queue.filter((q) => !q.wait);
      const began = now;
      sway = 0;
      for (let i = 0; i < 5 / STEP; i++) tick(STEP * 1.0001);
      const slept = now - began;
      for (const w of writtenAt.keys()) writtenAt[w] = -99;
      queue.push(...waits.map((q) => ({ ...q, at: q.at + slept })));
    }
    function afterwards() {
      if (calm && !touch) settle();
    }
    function step(dt) {
      if (calm) {
        const due = queue.some((q) => q.at <= now + dt);
        if (touch) for (let t = 0; t < dt; t += STEP) tick(STEP);
        else now += dt;
        if (due) {
          tick(1e-6);
          settle();
        }
        return;
      }
      left = Math.min(left + dt, 0.06);
      while (left >= STEP) {
        tick(STEP);
        left -= STEP;
      }
    }

    // ---- drawing ----
    function drawMinis(p, knot) {
      if (minis.every((m) => m.long.v < -MINI.high)) return;
      const y = (torn ? LONG : H - HOLE) - 16;
      minis.forEach((m, i) => {
        if (m.long.v < -MINI.high) return;
        const c = Math.cos(m.swing), s = Math.sin(m.swing);
        const hx = m.x, hy = m.y + MINI.hole;
        const top = add(p.o, p.Y, y * p.s);
        const colors = paints[i];
        const cy = Math.cos(m.yaw.v), sy = Math.sin(m.yaw.v);
        const Y = [s, c, 0], X0 = [c, -s, 0];
        const X = [X0[0] * cy, X0[1] * cy, -sy], N = [X0[0] * sy, X0[1] * sy, cy];
        const rootX = hx - Math.max(0, m.long.v) * Math.sin(m.swing);
        P.shape(m.mesh, (x, yy) => risen(m.bend, clamp(x / MINI.half, -1, 1), clamp(yy / (MINI.high - MINI.hole), 0, 1)), { o: [hx, hy, 0], X, Y, N, s: 1 }, { shiftY: MINI.hole, surface: -9 });
        // Every string runs up behind the tag to the one knot. That shows while the tag turns.
        P.drawTwine([knot, [knot[0] + (rootX - knot[0]) * 0.62, knot[1] + (top[1] - knot[1]) * 0.5], [rootX, top[1]]], 2.1, colors.twine, { shadow: 0.2, shift: [3, 5] });
        P.drawTwine([[rootX, top[1]], [hx - 1, hy + 1]], 2.1, colors.twine, { shadow: 0.2, shift: [3, 5] });
        P.drawShadow(m.mesh, miniForm, { size: 1, strength: 0.42 });
        if (!m.print) {
          const name = { x: MINI.half, y: 50, size: 12.5, bold: true, centre: true, text: themes[i].name, width: 40 };
          m.print = P.print(Pencil.print([name], { wide: MINI.half * 2, high: MINI.high, scale: dpr * 1.4 }), { wide: MINI.half * 2, high: MINI.high });
        }
        const open = clamp(m.open.v, 0, 1);
        P.drawSheet(m.mesh, miniForm, colors, [m.print, null], { front: true, thick: 0.7, face: { x: 0, y: 26, size: 0.52, open, lookX: 0, lookY: 0, wide: 0, glad: 0 } });
        P.drawTwine([[hx - 0.4, hy + 1.5], [hx + 0.6 - s * 5, hy - c * 5], [hx + 0.3 - s * (MINI.hole + 3), hy - c * (MINI.hole + 3)]], 2.1, colors.twine);
      });
    }

    function drawTag() {
      const p = pose();
      const front = facing(p);
      const colors = paints[theme];
      const side = front ? 0 : 1;
      const print = prints[side];
      const s = p.s;
      const flat = through ? Math.max(0, 1 - through * 4) : 1;
      const thick = through ? 4.6 : 3.9 * clamp(s, 0.5, 1.15);
      const line = rope.map((b) => project([b.x, b.y, b.z]));
      const slipping = through ? -height * 1.5 * through * through * 6 : 0;
      for (const q of line) q[1] += slipping;
      const [kx, ky] = [line[LINKS][0], line[LINKS][1]];
      drawMinis(p, [kx, ky]);

      const surface = mode === "hello" || mode === "opening" ? -34 : -24;
      const tearing = !torn && tear.p > 0;
      const mesh = torn || tearing ? tagMesh : wholeMesh;
      const form = torn || tearing ? tornForm : wholeForm;
      P.shape(mesh, tagBend, p, { shiftY: HOLE, surface, flat });
      const fadeOut = through ? Math.max(0, 1 - through * 3) : 1;
      if (fadeOut) P.drawShadow(mesh, form, { size: s, strength: (mode === "hello" ? 0.34 : 0.62) * fadeOut });
      if (tearing) {
        const q = stubPose();
        P.shape(slipMesh, (x, y) => tagBend(q.x + x, q.y + y) - q.z + tear.p * 14 + Math.max(0, x * tear.side) * tear.p * 0.16, q, { shiftY: 472, surface });
        P.drawShadow(slipMesh, slipForm, { size: s, strength: 0.34 });
      }
      const into = project(add(add(p.o, p.Y, 3 * s), p.N, 0));
      const over = project(add(add(p.o, p.Y, -(HOLE + 3) * s), p.N, (front ? -1 : 1) * 2 * s));
      const lean = Math.sin(yaw.v) * 5 * s;
      if (slipping > -height) {
        // One end of the twine goes behind the tag, the other in front, and they meet in the hole.
        P.drawTwine([[kx, ky], [over[0] + 4 * s - lean, over[1] + slipping], [into[0] + 1.5 * s, into[1] - 1 + slipping]], thick, colors.twine, { from: 9 });
      }
      const face = print && print.page.face
        ? { x: 0, y: print.page.face, size: 1, open: clamp(look.open.v, 0, 1.1), lookX: clamp(look.x.v, -1.2, 1.2) * (front ? 1 : -1), lookY: clamp(look.y.v, -1.2, 1.2), wide: look.wide.v, glad: now < gladUntil && !look.wide.to ? 1 : 0 }
        : null;
      const busy = calm ? 0 : clamp(Math.abs(yaw.speed) * 0.16 + Math.hypot(low.x - low.px, low.z - low.pz) / STEP / 800 - 0.08, 0, 1);
      P.drawSheet(mesh, form, colors, prints, { front, time: priceTime(side), face, thick: 1.5, s: Math.min(s, 1.3), shine: busy });
      if (tearing) P.drawSheet(slipMesh, slipForm, colors, prints, { front, thick: 1.5, s });
      if (slipping > -height) {
        P.drawTwine([[into[0] - 1.5 * s, into[1] + slipping], [over[0] - 4 * s + lean, over[1] + slipping], [kx, ky]], thick, colors.twine, { shadow: 0.2, shift: [2.5 * s, 4 * s] });
        P.drawTwine(line, thick, colors.twine, { shadow: 0.24, shift: [6, 11] });
        drawKnot(kx, ky, thick, colors.twine, 1);
        if (chosen) drawKnot(line[0][0], line[0][1], thick * 0.92, colors.twine, 0.8);
      }
    }
    /** Two turns of twine, pulled tight. */
    function drawKnot(x, y, w, twine, k) {
      const a = w * k;
      P.drawTwine([[x - a * 1.0, y + a * 0.95], [x - a * 0.1, y - a * 0.1], [x + a * 1.15, y - a * 0.75]], w, twine, { shadow: 0.2, shift: [1.5, 3] });
      P.drawTwine([[x - a * 1.2, y - a * 0.55], [x + a * 0.05, y + a * 0.3], [x + a * 1.05, y + a * 0.95]], w, twine, { from: 4 });
      P.drawTwine([[x - a * 0.95, y + a * 0.25], [x, y - a * 0.42], [x + a * 1.0, y + a * 0.2]], w * 0.92, twine, { from: 7 });
    }

    function drawSlip() {
      const c = Math.cos(slip.roll.v), s = Math.sin(slip.roll.v);
      const lift = slip.z.v;
      const at = { o: [slip.x.v, slip.y.v, lift], X: [c, s, 0], Y: [-s, c, 0], N: [0, 0, 1], s: slip.s.v };
      if (at.o[1] - 60 > height) return;
      P.shape(slipMesh, (x, y) => risen(slip.bend, x / HALF, (y + 42) / 84), at, { shiftY: 472, surface: -9 });
      P.drawShadow(slipMesh, slipForm, { size: slip.s.v, strength: 0.6 });
      P.drawSheet(slipMesh, slipForm, paints[theme], [slip.print, null], { front: true, time: calm ? 99 : now - slip.at, thick: 1.4, s: slip.s.v });
    }

    function draw() {
      P.begin();
      const f = nowFrame();
      const camera = [f.k, f.x, f.y];
      if (mode === "hello" || mode === "opening") {
        P.drawWall(wallColor, wallDark, through ? [hole.x, hole.y, 8.5 * size.v] : null);
      } else {
        if (dim > 0.01 && chosen) P.dim(0.5 * dim, [0.035, 0.04, 0.055], loops[chosen].line, { cam: camera, out: 3, loose: loops[chosen].loose.v });
        for (const id of [...order].reverse()) {
          const loop = loops[id];
          if (loop.fade < 0.01 || loop.drawn <= 0) continue;
          // Pulled tight, the two loose ends are gone and the line closes where they crossed.
          const cut = clamp(1 - loop.loose.v, 0, 1) * loop.over * 0.34;
          P.drawLine(loop.line, {
            cam: camera, out: 3, loose: loop.loose.v, wide: 2.5 + loop.press * 0.8, alpha: loop.fade,
            from: cut, to: Math.min(smooth(loop.drawn), 1 - cut), whole: clamp(1.1 - loop.loose.v, 0, 1),
            pluck: [loop.at, calm ? 0 : loop.pluck, loop.wave, clamp((loop.long * f.k) / 15, 12, 70)],
          });
        }
        if (lens.r.v > 1) {
          P.drawLine(ring, { cam: [lens.r.v, lens.x.v, lens.y.v], out: 0, loose: 1.6, wide: 4.4 });
          P.drawLine(ring, { cam: [lens.r.v - 8, lens.x.v, lens.y.v], out: 0, loose: 0.6, wide: 2.2, from: 0.02, to: 0.15, alpha: 0.75 });
        }
      }
      if (shown) drawTag();
      if (torn) drawSlip();
    }

    /** Everything that can be seen to move, as numbers. When they stay the same, nothing is drawn. */
    const seen = new Float64Array(64);
    let stillFor = 0;
    function moved() {
      const f = nowFrame();
      const list = [
        hole.x, hole.y, hole.z, low.x, low.y, low.z, rope[3].x, rope[3].y, yaw.v * 160, size.v * 300, ...bend.map((b) => b.v),
        f.k * 900, f.x, f.y, dim * 60, through * 300, tear.p * 100, lens.r.v, lens.x.v, look.x.v * 4, look.y.v * 4, look.open.v * 6, look.wide.v * 4,
        slip.x.v, slip.y.v, slip.z.v, slip.roll.v * 160, slip.s.v * 300, slip.bend[1].v, slip.bend[3].v, slip.bend[4].v,
        ...minis.flatMap((m) => [m.swing * 60, m.long.v, m.open.v * 6]), wallColor[0] * 99, theme * 9, now < gladUntil ? 9 : 0, revision,
        now < writing ? now * 99 : 0, ...order.map((id) => loops[id].fade * 20 + loops[id].drawn * 90 + loops[id].loose.v * 6 + loops[id].pluck * 2),
      ];
      let most = 0;
      for (let i = 0; i < list.length; i++) {
        most = Math.max(most, Math.abs(list[i] - seen[i]));
      }
      if (most > 0.03) for (let i = 0; i < list.length; i++) seen[i] = list[i];
      stillFor = most > 0.03 ? 0 : stillFor + 1;
      return most > 0.03;
    }

    function resize(next) {
      ({ width, height, dpr } = next);
      foot = next.foot || 0;
      ahead.forEach(P.forget);
      ahead.clear();
      minis.forEach((m) => {
        P.forget(m.print);
        m.print = null;
      });
      if (mode === "hello") {
        size.v = size.to = near();
        size.speed = 0;
        put({ ...pages.hello(), big: true, high: H, fresh: false }, 0);
        put({ ...pages.blank(), big: true, high: H, fresh: false }, 1);
        tear.print = prints[0];
        ahead.set("hint", lettering("hint"));
        place(width / 2, Math.max(74 + HOLE * near() * 0.4, (height - foot - 96 - H * near()) * 0.46 + HOLE * near()));
        yaw.v = restYaw();
        minis.forEach((m, i) => Object.assign(m.long, { v: [44, 34, 50][i], speed: 0 }));
      } else {
        slip.says = "";
        write(mode === "looking" || mode === "opening" ? "hint" : "back");
        if (chosen && mode !== "looking") {
          const close = mode !== "price" && mode !== "checking";
          const frame = frameOn(chosen, close);
          goTo(frame, true);
          size.to = close ? near() : far();
          hangAt(frame, close ? nearHole() : farHole());
        } else goTo(lookFrame(), true);
      }
      slipHome();
      revision++;
      afterwards();
    }

    /** The words and buttons, as boxes on the screen, for the keyboard and VoiceOver. */
    function words() {
      const list = [];
      if (shown && mode !== "opening" && mode !== "looking") {
        const front = facing(pose());
        const print = prints[front ? 0 : 1];
        const mesh = torn ? tagMesh : wholeMesh;
        const local = (x, y) => P.where(mesh, front ? x - HALF : HALF - x, y - HOLE);
        for (const item of print ? print.items : []) {
          if (item.silent) continue;
          const b = item.act || item.href ? boxOf(item, size.v) : { x: item.x, y: item.y - item.size, w: item.wide, h: item.leading * item.lines.length };
          if (item.stub) Object.assign(b, { x: 0, y: TEAR, w: W, h: H - TEAR });
          const q = [local(b.x, b.y), local(b.x + b.w, b.y), local(b.x, b.y + b.h), local(b.x + b.w, b.y + b.h)];
          const xs = q.map((c) => c[0]), ys = q.map((c) => c[1]);
          list.push({ tag: item.tag, text: item.say || item.lines.join(" "), act: item.act, href: item.href, pressed: item.pressed, x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) });
        }
      }
      if (mode === "looking") {
        const f = nowFrame();
        for (const id of order) {
          const p = things[id].shape.map((q) => onScreen(q, f));
          const x0 = Math.max(0, Math.min(...p.map((q) => q[0])) - 8), x1 = Math.min(width, Math.max(...p.map((q) => q[0])) + 8);
          const y0 = Math.max(0, Math.min(...p.map((q) => q[1])) - 8), y1 = Math.max(...p.map((q) => q[1])) + 8;
          if (x1 - x0 > 30) list.push({ tag: "button", text: `See the price of the ${things[id].label}`, act: `pick:${id}`, x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
        }
      }
      if (torn && slip.print && !slip.away) {
        const s = slip.s.to, t = slips[slip.says];
        list.push({ tag: t.act ? "button" : "p", text: t.text.replace("\n", " "), act: t.act, x: slip.x.to - HALF * s, y: slip.y.to - 42 * s, w: W * s, h: 84 * s });
      }
      if (shown) {
        minis.forEach((m, i) => {
          if (m.long.to > 0) list.push({ tag: "button", text: `${themes[i].name} paper`, act: `theme:${i}`, pressed: i === nextTheme, x: m.x - 25, y: m.y - 2, w: 50, h: 66 });
        });
      }
      return list;
    }

    const api = {
      step, draw, resize, act, down, drag, release, words, moved,
      /** The mouse is a little wind when it passes over the tag. */
      breeze(x, y, vx, vy) {
        finger = { x, y, at: now, down: false };
        const at = !calm && onTag(x, y);
        if (at) poke(at, clamp(Math.hypot(vx, vy) / 9000, 0, 0.12));
      },
      skip: (dt) => (now += dt),
      resting: () => stillFor > 24 && !queue.length && now > writing && (calm || mode !== "looking"),
      nextBlink: () => (shown && !calm && prints[up()] && prints[up()].page.face ? Math.max(0.05, blinkAt - now) : null),
      setCalm(on) {
        calm = on;
        afterwards();
      },
      onTheme: (run) => (changed = run),
      camera: nowFrame,
      lens: () => ({ x: lens.x.v, y: lens.y.v, r: Math.max(0, lens.r.v) }),
      get mode() {
        return mode;
      },
      get revision() {
        return revision;
      },
      get spoken() {
        return spoken;
      },
      get theme() {
        return themes[nextTheme].id;
      },
    };
    return api;
  };
})();
