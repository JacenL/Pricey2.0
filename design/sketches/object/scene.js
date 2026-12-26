// What happens in the sketch: the five moments, how the tag hangs and swings, and what is printed on it.
// It knows nothing about the page. page.js feeds it time and touches, and reads what to say.
(() => {
  const T = globalThis.PriceyTag;
  const { W, H, HOLE_Y, HOLE_R, TEAR, COLOR } = T;
  const SHADOW = "#161616"; // The photo's own darkest corner.
  const PHOTO = { w: 2353, h: 1568 };
  const STEP = 1 / 240;
  const GRAVITY = 4300;
  const LINKS = 5;
  const OVERLAP = 9;
  const STUB = [0, (TEAR + H) / 2 - HOLE_Y];

  // Everything on the desk. Names, prices, dates and shops are made up.
  const THINGS = {
    mouse: {
      label: "Mouse",
      name: "Pebble Mouse 2",
      full: "Pebble Mouse 2,\nwireless, white",
      price: "$79",
      about: "New",
      facts: [
        { price: "$79", kind: "new", checked: "Checked 23 December", source: "From Pebble’s own shop" },
        { price: "$38 to $46", kind: "used", checked: "Checked 19 December", source: "From 14 listings on Second Row" },
      ],
      others: ["Pebble Mouse, first version", "Lark Glide", "Orrin Slim Mouse"],
      begin: 0.08,
      zoom: 1.5,
      at: 0.25,
      outline: [[1785, 520], [1888, 544], [1900, 566], [1862, 664], [1822, 692], [1765, 692], [1706, 665], [1700, 638], [1742, 552]],
    },
    laptop: {
      label: "Laptop",
      name: "Slate 15 laptop",
      full: "Slate 15 laptop,\n2019, silver",
      price: "$180 to\n$240",
      about: "Depends on storage",
      unsure: true,
      facts: [
        { price: "$180 to $240", kind: "used", checked: "Checked 21 December", source: "From 31 listings on Second Row" },
      ],
      versions: [["256 GB", "$180"], ["512 GB", "$210"], ["1 TB", "$240"]],
      others: ["Slate 13 laptop", "Slate 15 laptop, 2021", "Orrin Book Pro"],
      begin: 0.22,
      zoom: 0.88,
      at: 0.17,
      outline: [[822, 158], [1095, 155], [1440, 250], [1768, 356], [1768, 388], [1660, 535], [1560, 668], [1528, 678], [1180, 552], [806, 426], [800, 405], [905, 300], [990, 226]],
    },
    chair: {
      label: "Chair",
      name: "Hollin shell chair",
      full: "Hollin shell chair,\noak legs",
      price: "$310",
      about: "Used, no longer sold new",
      facts: [
        { price: "$310", kind: "used", checked: "Checked 2 December", source: "From 9 listings on Second Row" },
      ],
      others: ["Hollin shell chair, steel legs", "Marlo tub chair", "Fenn desk chair"],
      begin: 0.4,
      zoom: 0.62,
      at: 0.2,
      outline: [[270, 378], [300, 392], [420, 476], [620, 600], [900, 670], [1190, 690], [1340, 840], [1460, 980], [1522, 1110], [1500, 1192], [1250, 1300], [1000, 1396], [800, 1412], [600, 1345], [440, 1180], [300, 910], [190, 680], [163, 540], [200, 440]],
    },
  };
  const ORDER = ["mouse", "laptop", "chair"];

  const LEFT = 28;
  const pages = {
    hello: () => ({
      face: true,
      seed: 3,
      items: [
        { tag: "h1", show: true, text: "Tap a thing,\nsee its price", x: LEFT, y: 154, size: 40, leading: 44, fit: true },
        { tag: "p", text: "Point your camera at something to find out what it costs today.", x: LEFT, y: 230, size: 17, leading: 22 },
        { tag: "p", bold: true, text: "For passengers, never for the driver.", x: LEFT, y: 284, size: 17, leading: 22 },
        { tag: "p", text: "When your phone isn’t sure what you tapped, it may send a picture of it to Claude, along with anything showing on its screen.", x: LEFT, y: 316, size: 17, leading: 22 },
      ],
      stub: { solid: true, text: "Turn on the camera", act: "start" },
    }),
    looking: () => ({
      face: true,
      seed: 5,
      items: [{ tag: "p", show: true, text: "Taking\na closer\nlook", x: LEFT, y: 196, size: 62, leading: 66 }],
    }),
    price: (id, thing) => ({
      face: true,
      seed: 7,
      items: [
        { tag: "h2", bold: true, text: thing.name, x: LEFT, y: 160, size: 33, fit: true },
        { tag: "p", show: true, text: thing.price, x: LEFT, y: thing.price.includes("\n") ? 246 : 322, size: 172, fit: true, leading: 172 * 1.04 },
        { tag: "p", text: thing.about, x: LEFT, y: 384, size: 26, fit: true },
      ],
      stub: { text: "Details", act: "details" },
    }),
    details: (id, thing) => {
      const items = [{ tag: "h2", bold: true, text: thing.full, x: LEFT, y: 100, size: 23, leading: 29 }];
      let y = 182;
      for (const fact of thing.facts) {
        items.push({ tag: "p", show: true, text: fact.price, after: fact.kind, x: LEFT, y, size: 32, width: 235, fit: true });
        items.push({ tag: "p", text: fact.checked, x: LEFT, y: y + 27, size: 17 });
        items.push({ tag: "a", bold: true, underline: true, color: COLOR.beet, text: fact.source, x: LEFT, y: y + 53, size: 17, href: "https://example.com/" });
        y += 122;
      }
      (thing.versions || []).forEach(([name, price], i) => {
        items.push({ tag: "p", text: name, x: LEFT, y: 306 + i * 34, size: 20 });
        items.push({ tag: "p", bold: true, text: price, x: 128, y: 306 + i * 34, size: 20 });
      });
      return { items, seed: 11, stub: { text: "Not right?", act: "wrong" } };
    },
    wrong: (id, thing) => ({
      seed: 13,
      items: [
        { tag: "h2", bold: true, text: "Which one is it?", x: LEFT, y: 112, size: 27 },
        ...thing.others.map((text, i) => ({
          tag: "button", underline: true, color: COLOR.beet, bold: true, text, x: LEFT, y: 176 + i * 66, size: 20, act: `other:${i}`,
        })),
      ],
      stub: { text: "None of these", act: "none" },
    }),
    thanks: () => ({
      face: true,
      seed: 17,
      items: [
        { tag: "p", show: true, text: "Thanks for\ntelling us", x: LEFT, y: 170, size: 44, leading: 50, fit: true },
        { tag: "p", text: "We’ll check this one. Nothing changes for other people until we have.", x: LEFT, y: 270, size: 20, leading: 27 },
      ],
      stub: { text: "Keep looking", act: "back" },
    }),
  };

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const easeOut = (t) => 1 - (1 - t) ** 3;
  const easeInOut = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

  function spring(value, stiffness, damping) {
    return { v: value, to: value, speed: 0, k: stiffness * stiffness, c: 2 * damping * stiffness };
  }
  function pull(s, dt) {
    s.speed += ((s.to - s.v) * s.k - s.speed * s.c) * dt;
    s.v += s.speed * dt;
  }

  // A closed line through the corner points, then once around by an unsteady hand, past its own start.
  function layLoop(points, seed, at) {
    const n = points.length;
    const base = [];
    for (let i = 0; i < n; i++) {
      const [a, b, c, d] = [-1, 0, 1, 2].map((o) => points[(i + o + n) % n]);
      const steps = Math.max(3, Math.round(Math.hypot(c[0] - b[0], c[1] - b[1]) / 12));
      for (let k = 0; k < steps; k++) {
        const t = k / steps;
        const mix = (p) =>
          0.5 * (2 * b[p] + (c[p] - a[p]) * t * 0.7 + (2 * a[p] - 5 * b[p] + 4 * c[p] - d[p]) * t * t * 0.7 + (3 * b[p] - a[p] - 3 * c[p] + d[p]) * t ** 3 * 0.7 + (c[p] - b[p]) * 2 * 0.3 * t);
        base.push([mix(0), mix(1)]);
      }
    }
    // A hand cuts corners.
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
    const random = T.randomFrom(seed);
    const waves = [1, 2, 3, 4, 6].map((f) => [f, random() * 6.28, (random() * 0.7 + 0.5) / f ** 0.35]);
    const start = Math.floor(count * at);
    const out = [];
    for (let i = 0; i < count + OVERLAP; i++) {
      const j = (start + i) % count;
      const q = soft[(j + 3) % count];
      const r = soft[(j - 3 + count) % count];
      const length = Math.hypot(q[0] - r[0], q[1] - r[1]) || 1;
      const turn = (i / count) * Math.PI * 2;
      const wobble = waves.reduce((sum, [f, phase, size]) => sum + Math.sin(turn * f + phase) * size, 0);
      const tail = i < OVERLAP ? 1 - i / OVERLAP : i > count ? (i - count) / OVERLAP : 0;
      out.push({ p: soft[j], n: [(q[1] - r[1]) / length, -(q[0] - r[0]) / length], wobble, ends: 15 * tail ** 1.4 });
    }
    return out;
  }

  function inside(point, polygon) {
    let hit = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const [ax, ay] = polygon[i];
      const [bx, by] = polygon[j];
      if (ay > point[1] !== by > point[1] && point[0] < ((bx - ax) * (point[1] - ay)) / (by - ay) + ax) hit = !hit;
    }
    return hit;
  }

  globalThis.makePriceyScene = function makePriceyScene({ makeCanvas, reduced = false }) {
    let width = 402;
    let height = 874;
    let bottom = 0;
    let dpr = 3;
    let photo = null;
    let wall = null;
    let paused = reduced;

    let now = 0;
    let left = 0;
    let queue = [];
    let mode = "hello";
    let chosen = null;
    let revision = 0;
    let hint = "";
    let spoken = "";

    const shadow = T.makeShadow(makeCanvas);
    const loops = {};
    ORDER.forEach((id, i) => {
      loops[id] = {
        line: layLoop(THINGS[id].outline, 40 + i * 9, THINGS[id].begin),
        loose: spring(1, 17, 0.42),
        drawn: 0,
        fade: 0,
        dye: 0,
        dyeAt: 0,
      };
    });

    const camera = { k: 1, x: 0, y: 0, tilt: 0 };
    let move = null;
    let sway = 0;
    let dim = 0;

    // The board hangs from a chain of light points. "hole" and "low" are the two that carry its weight.
    const rope = Array.from({ length: LINKS + 1 }, () => ({ x: 0, y: 0, px: 0, py: 0, w: 1 }));
    const hole = { x: 0, y: 0, px: 0, py: 0, w: 0.06 };
    const low = { x: 0, y: 0, px: 0, py: 0, w: 0.02 };
    const bodies = [...rope, hole, low];
    const yaw = spring(-0.11, 14.5, 0.36);
    const pitch = spring(-0.05, 15, 0.22);
    const bend = spring(0.0002, 21, 0.2);
    const size = spring(1, 20, 0.9);
    const wide = spring(0, 15, 0.7);
    const open = spring(1, 26, 0.8);
    const lookX = spring(0, 16, 0.8);
    const lookY = spring(0, 16, 0.8);
    let shown = true;
    let turns = 0;
    let length = 100;
    let lengthTo = 100;
    let grip = null;
    let tiltX = 0;
    let prints = [null, null];
    let stubOff = null;
    let through = 0;
    let slip = 0;
    let blinkAt = 3;
    let tiedAt = 0;
    let renamed = null;

    // It never hangs quite straight on, so its edge shows. With more to read it turns further towards you.
    let reading = true;
    const restYaw = () => (reading ? -0.11 : -0.2) + turns * Math.PI;
    const restPitch = () => (reading ? -0.05 : -0.1);

    const later = (seconds, run, wait = false) => queue.push({ at: now + seconds, run, wait });
    const cancel = () => (queue = []);

    // ---- places ----
    function fullSize() {
      return Math.min(1, (width - 44) / W, (height - 232) / H);
    }
    function priceSize() {
      return Math.min(0.68, (width - 100) / W, (height * 0.56 - 90) / (H - HOLE_Y));
    }
    function lookCamera() {
      const k = (height * 0.82) / PHOTO.h;
      const kk = Math.max(k, width / PHOTO.w);
      return { k: kk, x: width - 22 - 1925 * kk, y: 0 };
    }
    function centerOf(id) {
      const xs = THINGS[id].outline.map((p) => p[0]);
      const ys = THINGS[id].outline.map((p) => p[1]);
      return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2, h: Math.max(...ys) - Math.min(...ys) };
    }
    function frameOn(id, close) {
      const thing = THINGS[id];
      const c = centerOf(id);
      let k = ((height * 0.7) / PHOTO.h) * thing.zoom;
      let y = height * thing.at;
      if (close) {
        const room = height - 88 - bottom - H * fullSize() - 34;
        k = Math.min(k, (room * 0.86) / c.h);
        y = room * 0.5;
      }
      k = Math.max(k, width / PHOTO.w + 0.002);
      return {
        k,
        x: clamp(width / 2 - c.x * k, width - PHOTO.w * k, 0),
        y: Math.min(0, y - c.y * k),
      };
    }
    function goTo(frame, seconds, ease = easeOut) {
      move = { from: { k: camera.k, x: camera.x, y: camera.y }, to: frame, start: now, seconds, ease };
    }

    function handAt(time) {
      return {
        x: Math.sin(time * 0.83) * 4.2 + Math.sin(time * 1.9 + 1) * 1.5,
        y: Math.sin(time * 0.67 + 2) * 3.4 + Math.sin(time * 2.3) * 1.1,
      };
    }
    function onScreen(p, late = 0) {
      const hand = handAt(sway - late);
      return [p[0] * camera.k + camera.x + hand.x, p[1] * camera.k + camera.y + hand.y];
    }
    function loopPoints(id, from = 0, to = 1) {
      const loop = loops[id];
      const a = Math.floor(loop.line.length * from);
      const b = Math.ceil(loop.line.length * to);
      const late = mode === "looking" ? 0.07 : 0;
      const loose = loop.loose.v;
      return loop.line.slice(a, b).map(({ p, n, wobble, ends }) => {
        const s = onScreen(p, late);
        const out = 2.5 + loose * (8 + wobble * 2.1) + ends * (0.3 + 0.7 * loose);
        return [s[0] + n[0] * out, s[1] + n[1] * out];
      });
    }
    // The thread leaves the loop at its lowest place near the middle of the screen, and stays tied there.
    function tie(frame) {
      const kept = { ...camera };
      Object.assign(camera, frame);
      let best = -Infinity;
      loopPoints(chosen).forEach((p, i) => {
        const score = p[1] - Math.abs(p[0] - width / 2) * 6;
        if (score > best) [best, tiedAt] = [score, i];
      });
      Object.assign(camera, kept);
    }
    function anchor() {
      if (!chosen) return [width / 2, -30];
      const size = loops[chosen].line.length;
      return loopPoints(chosen, tiedAt / size, (tiedAt + 1) / size)[0];
    }

    // ---- the tag ----
    function paint(page) {
      const s = page.big ? fullSize() : Math.max(priceSize(), 0.6);
      return T.print(makeCanvas, page, Math.max(1.2, s * dpr));
    }
    function withStub(page) {
      if (!page.stub) return page;
      const { text, solid, act } = page.stub;
      return {
        ...page,
        items: [
          ...page.items.map((item) => ({ ...item })),
          { tag: "button", bold: true, text, act, x: LEFT, y: 467, size: solid ? 24 : 25, color: solid ? COLOR.board : COLOR.beet, stub: true, underline: !solid },
        ],
      };
    }
    function expand(page) {
      const items = [];
      const ruler = makeCanvas(2, 2).getContext("2d");
      for (const item of page.items) {
        items.push(item);
        if (item.after) {
          ruler.font = T.fontOf(item, item.size);
          const wide = Math.min(item.width, ruler.measureText(item.text).width);
          items.push({ tag: "p", bold: true, text: item.after, x: item.x + wide + 9, y: item.y, size: 19 });
        }
      }
      return { ...page, items };
    }
    function make(page, big) {
      return paint({ ...expand(withStub(page)), big });
    }
    const sideUp = () => (((turns % 2) + 2) % 2);
    function put(page, big) {
      prints[sideUp()] = make(page, big);
      revision++;
    }
    function turnTo(page, big = false) {
      turns += 1;
      reading = big;
      pitch.to = restPitch();
      prints[sideUp()] = make(page, big);
      yaw.to = restYaw();
      yaw.speed += 9;
      bend.speed += 0.006;
      revision++;
    }

    function stepBody(b, dt, gx, gy, drag) {
      const vx = (b.x - b.px) * drag;
      const vy = (b.y - b.py) * drag;
      b.px = b.x;
      b.py = b.y;
      b.x += vx + gx * dt * dt;
      b.y += vy + gy * dt * dt;
    }
    function hold(a, b, distance, slack) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy) || 1e-6;
      if (slack && d <= distance) return;
      const share = (d - distance) / d / (a.w + b.w);
      a.x += dx * share * a.w;
      a.y += dy * share * a.w;
      b.x -= dx * share * b.w;
      b.y -= dy * share * b.w;
    }
    const knotGap = () => 48 * size.v;
    const weightAt = () => 235 * size.v;

    function hang(dt) {
      const [ax, ay] = anchor();
      const before = hole.y - hole.py;
      const beforeX = hole.x - hole.px;
      const gx = tiltX * GRAVITY;
      for (const b of bodies) stepBody(b, dt, gx, GRAVITY, 1 - (b === hole || b === low ? 2.5 : 6) * dt);
      if (grip) {
        const share = clamp(grip.y / 235, -0.1, 1.4);
        const roll = Math.atan2(-(low.x - hole.x), low.y - hole.y);
        const gx2 = hole.x + (grip.x * Math.cos(roll) - grip.y * Math.sin(roll)) * size.v;
        const gy2 = hole.y + (grip.x * Math.sin(roll) + grip.y * Math.cos(roll)) * size.v;
        const ex = clamp(grip.tx - gx2, -60, 60) * 0.12;
        const ey = clamp(grip.ty - gy2, -60, 60) * 0.12;
        hole.x += ex * (1 - share * 0.6);
        hole.y += ey * (1 - share * 0.6);
        low.x += ex * share;
        low.y += ey * share;
        yaw.to = restYaw() + clamp(-grip.x * 0.0022 + (grip.tx - grip.x0) * 0.0024, -0.7, 0.7);
        pitch.to = restPitch() + clamp((grip.ty - grip.y0) * 0.0016, -0.35, 0.35);
        bend.to = clamp((grip.ty - grip.y0) * 0.000012, -0.0011, 0.0016);
      }
      const link = length / LINKS;
      for (let i = 0; i < 14; i++) {
        rope[0].x = ax;
        rope[0].y = ay;
        for (let j = 0; j < LINKS; j++) hold(rope[j], rope[j + 1], link, true);
        hold(rope[LINKS], hole, knotGap(), true);
        hold(hole, low, weightAt(), false);
      }
      // A jerk on the thread tips the board and bends it. A sideways one twists it.
      const jerk = hole.y - hole.py - before;
      const jerkX = hole.x - hole.px - beforeX;
      pitch.speed += clamp(-jerk * 0.9, -0.5, 0.5);
      bend.speed += clamp(jerk * 0.0022, -0.0011, 0.0011);
      yaw.speed += clamp(jerkX * 1.1, -0.35, 0.35);
    }

    function place(x, y) {
      const [ax, ay] = anchor();
      length = lengthTo = Math.max(12, y - ay - knotGap());
      rope.forEach((b, i) => {
        b.x = b.px = ax;
        b.y = b.py = ay + (length * i) / LINKS;
      });
      hole.x = hole.px = x;
      hole.y = hole.py = y;
      low.x = low.px = x;
      low.y = low.py = y + weightAt();
    }

    function pose() {
      return {
        x: hole.x,
        y: hole.y,
        s: size.v,
        yaw: yaw.v,
        pitch: pitch.v,
        roll: Math.atan2(-(low.x - hole.x), low.y - hole.y),
        bend: clamp(bend.v, -0.0022, 0.0022),
      };
    }

    // ---- the moments ----
    function hangAt(frame, y, seconds) {
      // The thread is as long as it needs to be once the picture has moved.
      const kept = { ...camera };
      Object.assign(camera, frame);
      const [, ay] = anchor();
      Object.assign(camera, kept);
      lengthTo = Math.max(10, y - ay - 48 * size.to);
      const from = length;
      const start = now;
      const grow = () => {
        const t = clamp((now - start) / seconds, 0, 1);
        length = from + (lengthTo - from) * easeOut(t);
        if (t < 1) later(STEP, grow);
      };
      grow();
    }
    const priceHole = () => Math.min(height * 0.45, height - 70 - bottom - (H - HOLE_Y) * priceSize());
    const closeHole = () => height - 88 - bottom - (H - HOLE_Y) * fullSize();

    function pick(id, from) {
      if (mode !== "looking") return;
      const thing = THINGS[id];
      cancel();
      chosen = id;
      renamed = null;
      mode = "price";
      hint = "";
      const loop = loops[id];
      const points = loopPoints(id);
      let near = 0;
      if (from) {
        let best = Infinity;
        points.forEach((p, i) => {
          const d = Math.hypot(p[0] - from[0], p[1] - from[1]);
          if (d < best) [best, near] = [d, i];
        });
      }
      loop.dyeAt = near / points.length;
      loop.drawn = 1;
      loop.loose.to = 0.12;
      const frame = frameOn(id, false);
      tie(frame);
      goTo(frame, 0.42);

      shown = true;
      reading = false;
      slip = 0;
      turns = 0;
      prints = [null, null];
      size.v = 0.3;
      size.to = priceSize();
      size.speed = 0;
      const [ax, ay] = anchor();
      length = 6;
      place(ax, ay + 20);
      length = 6;
      for (const b of [hole, low]) {
        b.py -= 1500 * STEP;
        b.px -= clamp((width / 2 - ax) * 2.4, -420, 420) * STEP;
      }
      yaw.v = restYaw() - 1.75;
      yaw.to = restYaw();
      yaw.speed = 0;
      pitch.v = -0.5;
      pitch.speed = 0;
      pitch.to = restPitch();
      bend.v = 0.0012;
      bend.speed = 0;
      bend.to = 0.0002;
      open.v = 0;
      open.to = 0;
      wide.v = wide.to = 0;
      hangAt(frame, priceHole(), 0.2);
      later(0.72, () => (open.to = 1));
      blinkAt = now + 3.4;
      if (thing.unsure) {
        put(pages.looking());
        spoken = "Taking a closer look";
        mode = "checking";
        later(0.45, () => {
          wide.to = 1;
          open.to = 1;
          pitch.to = 0.3;
          hangAt(frame, priceHole() - 46, 0.5);
        });
        const scan = (i) => {
          if (mode !== "checking") return;
          if (!paused) hole.px -= (i % 2 ? 1 : -1) * 1.1;
          lookX.to = i % 2 ? 0.95 : -0.95;
          later(0.42, () => scan(i + 1));
        };
        if (!paused) later(0.6, () => scan(0));
        later(2.3, () => {
          mode = "price";
          wide.to = 0;
          pitch.to = restPitch();
          hangAt(frame, priceHole(), 0.3);
          turnTo(pages.price(id, thing));
          spoken = `${thing.name}, ${thing.price.replace("\n", " ")}. ${thing.about}`;
        }, true);
      } else {
        put(pages.price(id, thing));
        spoken = `${thing.name}, ${thing.price}. ${thing.about}`;
      }
    }

    const current = () => renamed || THINGS[chosen];
    function details() {
      if (mode !== "price") return;
      cancel();
      mode = "details";
      open.to = 1;
      const thing = current();
      const frame = frameOn(chosen, true);
      goTo(frame, 0.5, easeInOut);
      size.to = fullSize();
      hangAt(frame, closeHole(), 0.45);
      turnTo(pages.details(chosen, thing), true);
      spoken = "";
    }
    function backToPrice(thing) {
      cancel();
      mode = "price";
      open.to = 1;
      const frame = frameOn(chosen, false);
      goTo(frame, 0.5, easeInOut);
      size.to = priceSize();
      hangAt(frame, priceHole(), 0.45);
      turnTo(pages.price(chosen, thing));
      spoken = `${thing.name}, ${thing.price.replace("\n", " ")}. ${thing.about}`;
    }

    function start() {
      if (mode !== "hello") return;
      cancel();
      mode = "opening";
      revision++;
      Object.assign(camera, lookCamera());
      const p = pose();
      stubOff = { pose: { ...p }, at: T.project(p, ...STUB, 0), vx: 40, vy: 60, print: prints[0] };
      hole.py += 260 * STEP;
      hole.px += 80 * STEP;
      open.to = 1;
      wide.to = 0.6;
      later(0.2, () => {
        const from = { x: hole.x, y: hole.y, s: size.v };
        const began = now;
        const slipping = () => {
          const t = clamp((now - began) / 0.62, 0, 1);
          slip = clamp(t * 4, 0, 1);
          through = Math.max(0.001, easeInOut(t));
          const e = t * t;
          size.v = size.to = from.s * Math.exp(e * Math.log(70));
          hole.x = hole.px = from.x + (width / 2 - from.x) * easeOut(t);
          hole.y = hole.py = from.y + (height * 0.42 - from.y) * easeInOut(t);
          low.x = low.px = hole.x;
          low.y = low.py = hole.y + weightAt();
          yaw.v += (0 - yaw.v) * 0.05;
          pitch.v += (0 - pitch.v) * 0.05;
          if (t < 1) later(STEP, slipping);
          else {
            shown = false;
            stubOff = null;
            wide.v = wide.to = 0;
            through = 0;
            look(true);
          }
        };
        slipping();
      });
    }

    function look(first) {
      mode = "looking";
      hint = "Tap something to see its price";
      revision++;
      ORDER.forEach((id, i) => {
        const loop = loops[id];
        loop.loose.to = 1;
        const drawnAlready = !first && id === chosen;
        loop.drawn = drawnAlready ? 1 : 0;
        loop.drawAt = now + (first ? 0.1 : 0.05) + i * 0.16;
      });
      chosen = null;
    }

    function back() {
      if (!chosen || mode === "leaving") return;
      cancel();
      mode = "leaving";
      revision++;
      spoken = "";
      grip = null;
      const from = length;
      const s = size.v;
      const began = now;
      yaw.to -= 1.5;
      const wind = () => {
        const t = clamp((now - began) / 0.24, 0, 1);
        length = from + (6 - from) * t * t;
        size.v = size.to = s + (0.16 - s) * t * t;
        if (t < 1) later(STEP, wind);
        else {
          shown = false;
          goTo(lookCamera(), 0.42, easeInOut);
          look(false);
        }
      };
      wind();
    }

    function act(name) {
      if (name === "start") start();
      else if (name === "details") details();
      else if (name === "back") back();
      else if (name === "wrong" && mode === "details") {
        mode = "wrong";
        turnTo(pages.wrong(chosen, THINGS[chosen]), true);
        spoken = "";
      } else if (name === "none" && mode === "wrong") {
        mode = "thanks";
        turnTo(pages.thanks(), true);
        spoken = "Thanks for telling us";
      } else if (name.startsWith("other:") && mode === "wrong") {
        const other = THINGS[chosen].others[Number(name.slice(6))];
        const price = { mouse: ["$59", "$34", "$45"], laptop: ["$160", "$420", "$275"], chair: ["$280", "$190", "$95"] }[chosen][Number(name.slice(6))];
        renamed = { ...THINGS[chosen], name: other, full: other.replace(", ", ",\n"), price, about: "Typical used price", versions: null, facts: [{ price, kind: "used", checked: "Checked 11 December", source: "From 8 listings on Second Row" }] };
        backToPrice(renamed);
      } else if (name.startsWith("pick:")) pick(name.slice(5));
      afterwards();
    }

    // ---- touch ----
    function onTag(x, y) {
      if (!shown || mode === "opening" || mode === "leaving") return false;
      const p = pose();
      return inside([x, y], T.outlineOf(0, H).map(([a, b]) => T.project(p, a, b, 0)));
    }
    function down(x, y) {
      if (!onTag(x, y)) return false;
      const p = pose();
      const dx = (x - p.x) / p.s;
      const dy = (y - p.y) / p.s;
      grip = {
        x: dx * Math.cos(p.roll) + dy * Math.sin(p.roll),
        y: -dx * Math.sin(p.roll) + dy * Math.cos(p.roll),
        x0: x, y0: y, tx: x, ty: y, moved: false,
      };
      return true;
    }
    function drag(x, y) {
      if (!grip) return;
      grip.tx = x;
      grip.ty = y;
      if (Math.hypot(x - grip.x0, y - grip.y0) > 7) grip.moved = true;
    }
    function up() {
      const moved = Boolean(grip && grip.moved);
      grip = null;
      yaw.to = restYaw();
      pitch.to = mode === "checking" ? -0.34 : restPitch();
      bend.to = 0.0002;
      afterwards();
      return moved;
    }
    function tap(x, y) {
      if (mode === "looking") {
        for (const id of ORDER) {
          if (inside([x, y], loopPoints(id))) {
            pick(id, [x, y]);
            return afterwards();
          }
        }
        hint = "Move closer, then tap the thing";
        spoken = hint;
        revision++;
      } else if (onTag(x, y)) {
        if (mode === "price") details();
        else if (mode === "details") backToPrice(current());
      } else if (mode !== "hello" && mode !== "opening") back();
      afterwards();
    }

    // ---- time ----
    function tick(dt) {
      now += dt;
      const due = queue.filter((q) => q.at <= now);
      if (due.length) {
        queue = queue.filter((q) => q.at > now);
        due.forEach((q) => q.run());
      }
      if (mode === "looking" && !paused) sway += dt;
      if (move) {
        const t = clamp((now - move.start) / move.seconds, 0, 1);
        const e = move.ease(t);
        for (const key of ["k", "x", "y"]) camera[key] = move.from[key] + (move.to[key] - move.from[key]) * e;
        if (t >= 1) move = null;
      }
      const away = mode === "looking" || mode === "opening" || mode === "hello" || mode === "leaving";
      dim += ((away ? 0 : 1) - dim) * Math.min(1, dt * 9);
      for (const id of ORDER) {
        const loop = loops[id];
        pull(loop.loose, dt);
        const mine = id === chosen;
        const visible = mode === "looking" || mine;
        loop.fade += ((visible ? 1 : 0) - loop.fade) * Math.min(1, dt * 14);
        if (mode === "looking" && loop.drawAt && now > loop.drawAt) loop.drawn = Math.min(1, loop.drawn + dt / 0.75);
        loop.dye = clamp(loop.dye + (mine && mode !== "leaving" ? dt / 0.26 : -dt / 0.2), 0, 1);
      }
      if (shown) {
        if (mode !== "opening" || through === 0) hang(dt);
        for (const s of [yaw, pitch, bend, size, wide, open, lookX, lookY]) pull(s, dt);
        if (!paused && now > blinkAt && mode !== "opening") {
          open.v = 0.05;
          blinkAt = now + 3.2 + ((now * 7.3) % 1) * 3;
        }
        if (grip) {
          lookX.to = clamp((grip.tx - hole.x) / 90, -1, 1);
          lookY.to = clamp((grip.ty - hole.y) / 90, -1, 1);
        } else if (mode !== "checking") {
          lookX.to = 0;
          lookY.to = chosen ? -0.8 : 0;
        } else lookY.to = -1;
      }
      if (stubOff) {
        const s = stubOff;
        s.vy += 4200 * dt;
        s.at[0] += s.vx * dt;
        s.at[1] += s.vy * dt;
        s.pose.roll += 1.1 * dt;
        s.pose.pitch -= 1.5 * dt;
        const [x, y] = T.project(s.pose, ...STUB, 0);
        s.pose.x += s.at[0] - x;
        s.pose.y += s.at[1] - y;
      }
    }
    function settle() {
      // With "reduce motion" on, jump to where everything comes to rest. Only real waiting is still waited for.
      const waits = queue.filter((q) => q.wait);
      queue = queue.filter((q) => !q.wait);
      const began = now;
      for (let i = 0; i < 6 / STEP; i++) tick(STEP);
      now = began + 6;
      queue.push(...waits.map((q) => ({ ...q, at: q.at + 6 })));
    }
    function afterwards() {
      if (paused && !grip) settle();
    }
    function step(dt) {
      if (paused) {
        now += dt;
        const due = queue.filter((q) => q.at <= now);
        queue = queue.filter((q) => q.at > now);
        due.forEach((q) => q.run());
        if (due.length) settle();
        if (grip) for (let i = 0; i < dt / STEP; i++) tick(STEP);
        return;
      }
      left += dt;
      while (left >= STEP) {
        tick(STEP);
        left -= STEP;
      }
    }

    // ---- drawing ----
    function paintWall() {
      const scale = Math.min(2, dpr);
      wall = makeCanvas(Math.ceil(width * scale), Math.ceil(height * scale));
      const ctx = wall.getContext("2d");
      const random = T.randomFrom(21);
      ctx.scale(scale, scale);
      ctx.fillStyle = "#1E4B46";
      ctx.fillRect(0, 0, width, height);
      ctx.lineCap = "round";
      // Broad brush strokes, each made of bristles, crossing the way a wall is painted.
      for (let i = 0; i < 210; i++) {
        const x = random() * width * 1.3 - width * 0.15;
        const y = random() * height * 1.1 - height * 0.05;
        const a = (random() < 0.6 ? -0.9 : 0.75) + (random() - 0.5) * 0.7;
        const reach = 70 + random() * 90;
        const broad = 34 + random() * 30;
        const curl = (random() - 0.5) * 24;
        const lighter = random() < 0.52;
        for (let b = 0; b < 22; b++) {
          const o = (b / 21 - 0.5) * broad;
          const sx = x - Math.sin(a) * o + (random() - 0.5) * 14 * Math.cos(a);
          const sy = y + Math.cos(a) * o + (random() - 0.5) * 14 * Math.sin(a);
          const l = reach * (0.75 + random() * 0.3);
          ctx.strokeStyle = lighter ? `rgba(92,150,132,${0.015 + random() * 0.045})` : `rgba(8,36,38,${0.02 + random() * 0.05})`;
          ctx.lineWidth = 1.5 + random() * 4;
          ctx.beginPath();
          ctx.moveTo(sx, sy);
          ctx.quadraticCurveTo(
            sx + Math.cos(a) * l * 0.5 - Math.sin(a) * curl, sy + Math.sin(a) * l * 0.5 + Math.cos(a) * curl,
            sx + Math.cos(a) * l, sy + Math.sin(a) * l,
          );
          ctx.stroke();
        }
      }
      const lamp = ctx.createRadialGradient(width * 0.2, height * 0.12, 10, width * 0.3, height * 0.3, height * 0.8);
      lamp.addColorStop(0, "rgba(255,226,150,.24)");
      lamp.addColorStop(0.45, "rgba(255,226,150,.05)");
      lamp.addColorStop(1, "rgba(4,14,18,.5)");
      ctx.fillStyle = lamp;
      ctx.fillRect(0, 0, width, height);
    }

    function drawPhoto(ctx) {
      ctx.fillStyle = SHADOW;
      ctx.fillRect(0, 0, width, height);
      if (!photo) return;
      const hand = handAt(sway);
      const w = PHOTO.w * camera.k;
      const h = PHOTO.h * camera.k;
      // A little larger than needed, so a moving hand never shows its edge.
      const grow = 7;
      const x = camera.x + hand.x - grow;
      const y = Math.min(camera.y + hand.y, grow) - grow;
      ctx.drawImage(photo, x, y, w + grow * 2, h + grow * 2);
      const from = y + h * 0.74;
      const to = y + h * 0.99;
      const fade = ctx.createLinearGradient(0, from, 0, to);
      for (let i = 0; i <= 8; i++) {
        const t = i / 8;
        fade.addColorStop(t, `rgba(22,22,22,${t * t * (3 - 2 * t)})`);
      }
      ctx.fillStyle = fade;
      ctx.fillRect(0, from, width, Math.max(0, height - from));
      if (dim > 0.01) {
        // Everything but the chosen thing steps back.
        ctx.beginPath();
        ctx.rect(0, 0, width, height);
        if (chosen) {
          const points = loopPoints(chosen);
          points.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
          ctx.closePath();
        }
        ctx.fillStyle = `rgba(18,13,14,${0.46 * dim})`;
        ctx.fill("evenodd");
      }
    }

    function drawLoops(ctx) {
      for (const id of [...ORDER].reverse()) {
        const loop = loops[id];
        if (loop.fade < 0.02 || loop.drawn <= 0) continue;
        ctx.save();
        ctx.globalAlpha = loop.fade;
        const e = easeInOut(loop.drawn);
        // Pulled tight, the two loose ends are gone and the loop closes where they crossed.
        const cut = clamp(1 - loop.loose.v, 0, 1) * (OVERLAP / 2 - 0.5) / loop.line.length;
        const to = Math.min(e, 1 - cut);
        T.drawThread(ctx, loopPoints(id, Math.min(cut, to), to), "cotton", 4.2);
        if (loop.dye > 0) {
          const all = loopPoints(id, cut, 1 - cut);
          const n = all.length;
          const reach = Math.ceil(easeOut(loop.dye) * n);
          const middle = Math.floor(loop.dyeAt * n);
          const a = Math.max(0, middle - reach);
          const b = Math.min(n, middle + reach + 1);
          T.drawThread(ctx, all.slice(a, b), "raspberry", 4.4, 0);
        }
        ctx.restore();
      }
    }

    function drawHanging(ctx, p) {
      const thread = "raspberry";
      const thick = 4.4;
      const knot = rope[LINKS];
      const lifted = slip ? { x: 0, y: -slip * height } : { x: 0, y: 0 };
      const line = rope.map((b) => [b.x + lifted.x, b.y + lifted.y]);
      const kx = knot.x + lifted.x;
      const ky = knot.y + lifted.y;
      const s = Math.min(p.s, 1.2);
      if (through < 0.3) T.drawShadow(ctx, p, shadow, (chosen ? 0.72 : 0.6) * (1 - through / 0.3), 26 * Math.min(p.s, 1.6));
      const into = [p.x, p.y + 3 * s];
      if (slip < 1) T.drawThread(ctx, [[kx, ky], [(kx + into[0]) / 2 + 9 * s, (ky + into[1]) / 2 + lifted.y], [into[0] + 2 * s, into[1] + lifted.y]], thread, thick);
      const torn = Boolean(stubOff);
      const front = T.drawTag(ctx, p, prints, 0, torn ? TEAR : H);
      const print = prints[front ? 0 : 1];
      if (print && print.page.face) T.drawFace(ctx, p, front, { x: lookX.v, y: lookY.v, wide: wide.v, open: clamp(open.v, 0, 1.1) });
      if (slip < 1) {
        T.drawThread(ctx, [[kx, ky], [(kx + into[0]) / 2 - 9 * s, (ky + into[1]) / 2 + lifted.y], [into[0] - 2 * s, into[1] + lifted.y]], thread, thick, 0.3);
        T.drawThread(ctx, line, thread, thick);
        T.drawKnot(ctx, kx, ky, thread, thick);
        if (chosen) T.drawKnot(ctx, line[0][0], line[0][1], thread, thick);
      }
    }

    function words() {
      const y = height - 34 - bottom;
      const list = [];
      if (hint && mode === "looking") list.push({ id: "hint", text: hint, x: 24, y, size: 19 });
      if (chosen && mode !== "leaving" && mode !== "thanks") list.push({ id: "back", text: "Keep looking", x: 24, y, size: 19, act: "back" });
      return list;
    }

    function draw(ctx) {
      ctx.save();
      ctx.scale(dpr, dpr);
      const hanging = pose();
      const welcome = mode === "hello" || mode === "opening";
      if (!welcome || through > 0) drawPhoto(ctx);
      if (welcome) {
        if (!wall) paintWall();
        ctx.save();
        if (through > 0) {
          ctx.beginPath();
          ctx.rect(0, 0, width, height);
          ctx.ellipse(hole.x, hole.y, HOLE_R * size.v, HOLE_R * size.v, 0, 0, Math.PI * 2);
          ctx.clip("evenodd");
        }
        ctx.drawImage(wall, 0, 0, width, height);
        ctx.restore();
      } else drawLoops(ctx);
      if (shown) drawHanging(ctx, hanging);
      if (stubOff) T.drawTag(ctx, stubOff.pose, [stubOff.print, null], TEAR, H);
      for (const word of words()) {
        ctx.font = T.fontOf({ bold: true }, word.size);
        ctx.fillStyle = COLOR.cotton;
        ctx.fillText(word.text, word.x, word.y);
        if (word.act) {
          const w = ctx.measureText(word.text).width;
          T.drawThread(ctx, [[word.x, word.y + 8], [word.x + w * 0.3, word.y + 9.6], [word.x + w * 0.7, word.y + 7.4], [word.x + w + 2, word.y + 8.6]], "cotton", 2, 0);
        }
      }
      ctx.restore();
    }

    function resize(next) {
      ({ width, height, dpr } = next);
      bottom = next.bottom || 0;
      wall = null;
      move = null;
      if (mode === "hello") {
        size.v = size.to = fullSize();
        prints = [make(pages.hello(), true), null];
        place(width / 2, Math.max(58, (height - H * size.v) * 0.46 + HOLE_Y * size.v));
      } else if (chosen) {
        const close = mode === "details" || mode === "wrong" || mode === "thanks";
        const frame = frameOn(chosen, close);
        Object.assign(camera, frame);
        size.to = close ? fullSize() : priceSize();
        hangAt(frame, close ? closeHole() : priceHole(), 0.2);
      } else Object.assign(camera, lookCamera());
      revision++;
      afterwards();
    }

    return {
      step,
      draw,
      resize,
      act,
      tap,
      down,
      drag,
      up,
      setPhoto: (image) => (photo = image),
      // How far the phone leans sideways, from -1 to 1. The tag hangs true.
      lean: (x) => (tiltX = paused ? 0 : clamp(x, -0.4, 0.4)),
      calm: (on) => {
        paused = on;
        afterwards();
      },
      get mode() {
        return mode;
      },
      get revision() {
        return revision;
      },
      get spoken() {
        return spoken;
      },
      // Changes whenever a new picture is needed, so a tag at rest costs nothing.
      signature: () =>
        [
          mode, revision, hole.x, hole.y, low.x, low.y, rope[2].x, yaw.v, pitch.v, bend.v, size.v, wide.v, open.v, lookX.v, lookY.v,
          camera.k, camera.x, camera.y, sway, dim, through, stubOff ? now : 0,
          ...ORDER.flatMap((id) => [loops[id].fade, loops[id].drawn, loops[id].dye, loops[id].loose.v]),
        ].map((v) => (typeof v === "number" ? v.toFixed(3) : v)).join(),
      pose,
      words,
      side: sideUp,
      page: () => (shown && mode !== "opening" && mode !== "leaving" ? prints[sideUp()] : null),
      things: () =>
        mode === "looking"
          ? ORDER.map((id) => {
              const points = loopPoints(id);
              const xs = points.map((p) => p[0]);
              const ys = points.map((p) => p[1]);
              const x = Math.max(0, Math.min(...xs));
              const y = Math.max(0, Math.min(...ys));
              return { id, label: THINGS[id].label, x, y, w: Math.min(width, Math.max(...xs)) - x, h: Math.max(...ys) - y };
            })
          : [],
    };
  };
})();
