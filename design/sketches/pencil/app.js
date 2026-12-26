// The five moments, how one flows into the next, and everything a finger can do.
(() => {
  "use strict";

  const { clamp, mix, noise, soften, even, ring } = window.Hand;
  const { makePainter, project, unproject } = window.Paint;
  const { Line, Tag, Strip, spring, pull } = window.Body;
  const { write, face: drawnFace } = window.Writing;
  const { Themes } = window;

  const find = (id) => document.getElementById(id);
  const stage = find("stage"), canvas = find("paper"), photo = find("photo"), lens = find("lens");
  const lensPhoto = lens.firstElementChild;
  const targets = find("targets"), words = find("words"), said = find("said");

  const STEP = 1 / 240;
  const TAG = { size: [150, -32, 388, 44], hole: [0, 0, 9, 1] };
  const STUB = { size: [150, -12, 68, 0], hole: [128, 0, 4.5, -1] };
  const STUB_AT = 400; // the middle of the stub's holes, below the hole of the tag
  const LENS = 66;
  const WIDTHS = { outline: 3.5, chosen: 5.2 };

  // The address can ask for the other photo, a theme, less motion and a moment: index.html#price@0.5,coal,dark,calm
  const asked = decodeURIComponent(location.hash.slice(1)).split(",").filter(Boolean);
  const posing = asked.some((a) => a.includes("@")); // a still for a picture changes nothing that is remembered
  const calm = asked.includes("calm") ? { matches: true } : window.matchMedia("(prefers-reduced-motion: reduce)");
  const Scene = asked.includes("dark") ? window.Photo.dark : window.Photo.bright;
  const Things = Scene.things;

  const view = { W: 402, H: 874, dpr: 2, safe: 0, least: 0.5, line: 756 };
  let paint = null;
  let now = 0; // seconds since the page opened, as the sketch counts them
  let moment = "first";
  let thing = null;
  let found = null; // what the tag says about it: name, price, note
  let queue = [];
  let awake = 0;

  const later = (seconds, run) => queue.push({ at: now + seconds, run });
  const wake = (seconds = 0.4) => { awake = Math.max(awake, now + seconds); };

  // --------------------------------------------------------------- the colours

  let saved = null;
  try { saved = localStorage.getItem("pricey-pencil-theme"); } catch { /* A private window may refuse. */ }
  let themeName = asked.find((a) => Themes.all[a]) || (Themes.all[saved] ? saved : Themes.first);
  let themeFrom = Themes.all[themeName];
  let themeAt = -9;
  const theme = () => Themes.blend(themeFrom, Themes.all[themeName], calm.matches ? 1 : clamp((now - themeAt) / 0.34, 0, 1));

  /** The few colours the page itself needs: its ground, and the ring around what the keyboard is on. */
  function dressPage() {
    const css = (c) => `rgb(${c.map((v) => Math.round(v * 255)).join(" ")})`;
    const t = Themes.all[themeName], root = document.documentElement.style;
    root.setProperty("--ground", css(t.veil));
    root.setProperty("--ring", css(t.pencil));
    root.setProperty("--ring-under", css(t.paper));
    document.querySelector("meta[name=theme-color]").content = css(t.wall);
  }

  function dress(name, from) {
    if (name === themeName) {
      tag.hit(from * 60, 200, 0.8);
      return;
    }
    themeFrom = theme();
    themeName = name;
    themeAt = now;
    dressPage();
    if (!posing) try { localStorage.setItem("pricey-pencil-theme", name); } catch { /* It lasts until the page closes. */ }
    // It spins once and is made of the other paper.
    tag.turns += from < 0 ? -2 : 2;
    tag.pitch.go += 2;
    say(`${Themes.all[name].name} paper`);
    buildTargets();
    wake(1);
  }

  // --------------------------------------------------------------- the picture

  const cam = { x: spring(0, 13, 1), y: spring(0, 13, 1), k: spring(0.5, 13, 1), clock: 0, sway: 0, pan: 0 };

  function sway(late = 0) {
    const t = cam.clock - late;
    return [(6 * noise(t / 1.1, 21) + 1.5 * noise(t / 0.31, 22)) * cam.sway, (5 * noise(t / 1.25, 31) + 1.3 * noise(t / 0.36, 32)) * cam.sway];
  }
  /** Scale and place that bring a point of the photo to the screen. */
  function flat(late = 0) {
    const [sx, sy] = sway(late);
    const k = cam.k.v;
    return [k, view.W / 2 - cam.x.v * k + sx, view.H / 2 - cam.y.v * k + sy];
  }
  const onScreen = (p, f = flat()) => [p[0] * f[0] + f[1], p[1] * f[0] + f[2]];

  function keepInside(c) {
    const w = view.W / 2 / c.k + 9 / c.k, h = view.H / 2 / c.k + 9 / c.k;
    const { w: W, h: H } = window.Photo;
    return { k: c.k, x: clamp(c.x, w, W - w), y: clamp(c.y, h, H - h) };
  }
  function aim(c, now_ = false, free = false) {
    const inside = keepInside(c);
    // A stopped picture is a print: it may be lifted off its lower edge, but never off its upper one.
    const to = free ? { ...inside, y: Math.max(c.y, view.H / 2 / c.k) } : inside;
    for (const key of ["x", "y", "k"]) {
      cam[key].to = to[key];
      if (now_) Object.assign(cam[key], { v: to[key], go: 0 });
    }
  }
  let home = null;
  const homeView = () => ({ k: view.least, x: home === null ? Scene.start : home, y: window.Photo.h / 2 });

  // The outlines. They are drawn a little outside each thing, once, and then only moved.
  const outlines = new Map();
  function around(t, room) {
    const p = soften(even([...t.shape, t.shape[0]], 34).slice(0, -1), 2);
    const area = p.reduce((sum, a, i) => sum + a[0] * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * a[1], 0);
    const out = room * Math.sign(area);
    return p.map((q, i) => {
      const a = p[(i + p.length - 2) % p.length], b = p[(i + 2) % p.length];
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const away = out * (1 + 0.22 * noise(i / 8, 77));
      return [q[0] + ((b[1] - a[1]) / d) * away, q[1] - ((b[0] - a[0]) / d) * away];
    });
  }
  /** Once round, past the beginning, with the end a little off, as a hand does it. */
  function loop(points, start, over) {
    const n = points.length;
    const long = Math.min(n - 1, Math.max(3, Math.round(n * 0.05)));
    const line = [];
    for (let i = 0; i < n + long; i++) {
      const p = points[(start + i) % n];
      const past = Math.max(0, i - n + 1) / long;
      const c = points.middle;
      const k = 1 + (past * over) / Math.max(60, Math.hypot(p[0] - c[0], p[1] - c[1]));
      line.push([c[0] + (p[0] - c[0]) * k, c[1] + (p[1] - c[1]) * k]);
    }
    return line;
  }
  function layOutlines() {
    Things.forEach((t, i) => {
      const points = around(t, 15);
      points.middle = points.reduce((s, p) => [s[0] + p[0] / points.length, s[1] + p[1] / points.length], [0, 0]);
      const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]);
      outlines.set(t.id, {
        points,
        box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
        mesh: paint.lines([{ points: loop(points, Math.floor(points.length * 0.4), 13), w: WIDTHS.outline, press: 0.80, t0: 0, t1: 1, seed: i * 17 + 3, wobble: 2.4, calm: 3 }]),
        from: 0.25 + i * 0.12, // when it is written
        gone: null, // when it is rubbed out
        wide: spring(1, 26, 0.6),
      });
    });
  }
  let chosen = null; // the line around the thing that was tapped

  function choose(t, from) {
    const o = outlines.get(t.id);
    let start = 0, nearest = Infinity;
    const f = flat();
    o.points.forEach((p, i) => {
      const s = onScreen(p, f);
      const d = Math.hypot(s[0] - from[0], s[1] - from[1]);
      if (d < nearest) [nearest, start] = [d, i];
    });
    if (chosen) paint.drop(chosen.mesh);
    const seed = 1 + Math.floor(Math.random() * 900);
    chosen = {
      mesh: paint.lines([{ points: loop(o.points, start, 20), w: WIDTHS.chosen, press: 0.92, t0: 0, t1: 1, seed, wobble: 3, calm: 3 }]),
      points: o.points, at: now, gone: null,
    };
  }

  const boxOf = (t) => {
    const [l, u, r, d] = outlines.get(t.id).box;
    const f = flat();
    const a = onScreen([l, u], f), b = onScreen([r, d], f);
    return { left: a[0], top: a[1], right: b[0], bottom: b[1] };
  };
  const inView = () => Things.filter((t) => {
    const b = boxOf(t);
    const w = Math.min(b.right, view.W) - Math.max(b.left, 0), h = Math.min(b.bottom, view.line - 10) - Math.max(b.top, 0);
    return w > 44 && h > 24;
  });

  function thingAt(x, y) {
    const f = flat();
    let best = null, nearest = 24; // The touch area of a thin thing is still 44 points.
    for (const t of inView()) {
      const p = t.shape.map((q) => onScreen(q, f));
      let inside = false, gap = Infinity;
      for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
        const [ax, ay] = p[i], [bx, by] = p[j];
        if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
        const k = clamp(((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / ((bx - ax) ** 2 + (by - ay) ** 2 || 1), 0, 1);
        gap = Math.min(gap, Math.hypot(x - ax - (bx - ax) * k, y - ay - (by - ay) * k));
      }
      if (inside) gap = gap < 0 ? gap : Math.min(gap, 1);
      if (gap < nearest) [nearest, best] = [gap, t];
    }
    return best;
  }

  // ------------------------------------------------------------- what hangs

  const line = new Line();
  const tag = new Tag({ links: 7, heavy: 0.22 });
  const strip = new Strip();
  const minis = Object.keys(Themes.all).map((name) => {
    const t = new Tag({ heavy: 0.16 });
    t.size = spring(0.165, 14, 0.7);
    return { name, tag: t, x: spring(900, 7.5, 0.95), ink: null };
  });
  let minisOut = true;
  const tagX = spring(340, 11, 0.76); // where on the line the tag hangs
  let tied = { kind: "top" }; // what the tag hangs from: the top, the line, or a point of the photo
  let longTo = 60;
  let stub = { on: true, tear: spring(0, 24, 0.7), side: 1 };
  const face = { x: spring(0, 24, 0.85), y: spring(48, 24, 0.85), k: spring(1, 24, 0.85) };
  const eyes = { x: spring(0, 15, 0.8), y: spring(0, 15, 0.8), wide: spring(0, 14, 0.7), smile: spring(0.4, 12, 0.7), round: spring(0, 15, 0.8), blink: 2.2 };
  const rub = { at: null }; // when the wall is rubbed away
  const veil = spring(0, 12, 1);
  const glass = { r: spring(0, 15, 0.72), x: spring(200, 9, 1), y: spring(200, 9, 1) };
  let missed = null;
  let leaning = 0;

  const front = [], back = [], onStrip = []; // what is written, the newest last

  /** Rubs out what is there and writes the new page. */
  function put(list, page) {
    for (const ink of list) if (ink.gone === null) ink.gone = now;
    if (page) list.push({ page, at: now, gone: null });
    if (calm.matches) while (list.length && list[0].gone !== null) paint.forget(list.shift().page);
  }
  const top = (list) => {
    const ink = list[list.length - 1];
    return ink && ink.gone === null ? ink : null;
  };
  const wear = (ink) => (ink.gone === null ? 0 : clamp((now - ink.gone) / 0.18, 0, 1));

  const density = (s) => clamp(s * view.dpr * 1.05, 1.5, 3.6);
  const compose = (...rest) => write(paint, density(1), ...rest);

  // The pages of the things in view are written ahead of time, so a tap has nothing to wait for.
  const ready = new Map();
  function prepare() {
    const next = inView().find((t) => !ready.has(t.id));
    if (next) ready.set(next.id, compose(next.unsure ? "closer" : "price", next));
  }

  // ------------------------------------------------------------ where things go

  function spot(name) {
    const { W, H, line: y } = view;
    if (name === "first") {
      const s = Math.min(1.16, (W - 40) / 300, (y - 96) / 500);
      return { s, y: Math.min(y - 40 - 468 * s, 0.17 * H) + 0, yaw: -0.05, curl: 0 };
    }
    if (name === "look") return { s: 0.185 };
    if (["details", "fix"].includes(name)) {
      const s = Math.min(1.1, (W - 40) / 300, (y * 0.68) / 420);
      return { s, y: y - 24 - 388 * s, yaw: 0.04, curl: -0.5 };
    }
    const s = Math.min(0.94, (W - 64) / 300, (y * 0.55) / 420);
    return { s, y: y - 26 - 388 * s, yaw: -0.07, curl: name === "price" && canTurn() ? 1.3 : 0.4 };
  }
  const canTurn = () => Boolean(found && !found.corrected && ["price", "details", "fix"].includes(moment));

  /** Moves the picture so the thing sits above the tag, and finds where to tie the string. */
  function frame(t, name) {
    const place = spot(name);
    const floor = place.y - 50 * place.s - 30;
    const roof = 46 + view.safe * 0.4;
    const o = outlines.get(t.id);
    const l = Math.max(0, o.box[0]), u = Math.max(0, o.box[1]), r = Math.min(window.Photo.w, o.box[2]), d = o.box[3];
    const high = u > 0 ? roof : 0; // What runs off the picture may run off the screen.
    const k = clamp(Math.min((view.W - 48) / (r - l), (floor - high) / (d - u)), (view.W + 20) / window.Photo.w, view.least * 2.5);
    const c = { k, x: (l + r) / 2, y: (u + d) / 2 + (view.H / 2 - (high + floor) / 2) / k };
    aim(c, false, true);
    const f = [cam.k.to, view.W / 2 - cam.x.to * cam.k.to, view.H / 2 - cam.y.to * cam.k.to];
    let best = -Infinity, knot = o.points[0];
    for (const p of o.points) {
      const s = onScreen(p, f);
      if (s[0] < 30 || s[0] > view.W - 30 || s[1] < 20 || s[1] > floor + 14) continue;
      const score = s[1] - Math.abs(s[0] - view.W / 2) * 1.6;
      if (score > best) [best, knot] = [score, p];
    }
    const at = onScreen(knot, f);
    const room = 150 * place.s + 12;
    const x = clamp(at[0], room, view.W - room);
    tied = { kind: "thing", point: knot };
    longTo = Math.max(10, Math.hypot(x - at[0], place.y - 50 * place.s - at[1]));
    return { ...place, x };
  }

  function anchor() {
    if (tied.kind === "line") return { line, x: tagX.v };
    if (tied.kind === "thing") {
      const [x, y] = onScreen(tied.point);
      return { x, y };
    }
    return { x: view.W / 2, y: -40 };
  }
  const anchorPoint = () => {
    const a = anchor();
    return a.line ? a.line.at(a.x) : [a.x, a.y];
  };

  /** Ties the string somewhere else. It is as long as it has to be, and is then pulled in. */
  function retie() {
    const [x, y] = anchorPoint();
    const n = tag.rope.length - 1;
    const kx = tag.hole.x, ky = tag.hole.y - tag.loop;
    tag.rope.forEach((p, i) => {
      p.x = p.px = mix(x, kx, i / n);
      p.y = p.py = mix(y, ky, i / n);
    });
    tag.long = Math.hypot(kx - x, ky - y) + 4;
  }

  function settle(name, spec, options = {}) {
    const chance = (Math.random() - 0.5) * 2;
    tag.size.to = spec.s;
    tag.rest.yaw = spec.yaw || 0;
    tag.rest.pitch = -0.03;
    tag.curl.to = spec.curl || 0;
    tag.curlLong = found && found.versions ? 50 : 78;
    tag.lead(spec.x, spec.y, { speed: 22, time: 0.44, roll: chance * 0.10, ...options });
  }

  // -------------------------------------------------------------- the moments

  function go(name, { t = thing, from = 0 } = {}) {
    const before = moment;
    moment = name;
    thing = t;
    queue = [];
    missed = null;
    glass.r.to = name === "closer" ? LENS : 0;
    wake(1.5);

    if (name === "look") {
      thing = found = null;
      aim(homeView());
      veil.to = 0;
      if (chosen) chosen.gone = now;
      Things.forEach((q, i) => {
        const o = outlines.get(q.id);
        if (o.gone !== null) Object.assign(o, { gone: null, from: now + 0.1 + i * 0.05 });
      });
      put(front, compose("look"));
      put(back, null);
      hint("Tap a thing to see its price");
      tied = { kind: "line" };
      longTo = 8;
      tagX.v = clamp(tag.hole.x, 60, view.W + 30);
      tagX.to = view.W - 58;
      tag.turns = Math.round(tag.turns / 2) * 2;
      const [x, y] = line.at(tagX.to);
      settle(name, { ...spot("look"), x, y: y + 17 }, { time: before === "first" ? 0.5 : 0.4, speed: before === "first" ? 12 : 15, roll: 0 });
      retie();
      showMinis(false);
      ready.clear();
      for (let i = 0; i < Things.length; i++) later((before === "first" ? 1 : 0.5) + i * 0.15, prepare);
    }

    if (name === "closer" || name === "price") {
      const fresh = before === "look";
      const page = ready.get(t.id);
      ready.delete(t.id);
      if (name === "price" && !found) found = { ...t };
      if (name === "closer") put(front, page || compose("closer"));
      else if (before !== "details") put(front, (fresh && page) || compose("price", found, { fast: fresh, corrected: found.corrected }));
      frontUp(from);
      const spec = frame(t, name);
      if (fresh) {
        retie();
        // The harder the pull, the wilder the swing. It is never the same pull twice.
        const side = Math.sign(tag.hole.x - spec.x) * (Math.random() < 0.8 ? 1 : -1);
        settle(name, spec, { roll: side * (0.09 + Math.random() * 0.11) });
        tag.yaw.go += (Math.random() < 0.5 ? -1 : 1) * (3 + Math.random() * 3);
        tag.pitch.go += 2 + Math.random() * 3;
        put(back, null);
      } else {
        settle(name, spec, { speed: 15, time: 0.5 });
      }
      veil.to = 0.5;
      hint("Keep looking", "look");
      showMinis(false);
      if (name === "closer") {
        glass.x.v = from ? from[0] : view.W / 2;
        glass.y.v = from ? from[1] : view.H / 4;
        later(1.95, () => {
          found = { ...t };
          go("price");
        });
      }
    }

    if (name === "details" || name === "fix") {
      put(back, compose(name, thing));
      backUp(from);
      settle(name, frame(thing, name), { speed: 14, time: 0.55 });
      hint("Keep looking", "look");
      showMinis(name === "details");
    }

    if (name === "thanks") {
      found = null;
      put(front, compose("thanks"));
      frontUp(from);
      settle(name, frame(thing, name), { speed: 14, time: 0.4 });
      hint("Keep looking", "look");
      showMinis(false);
    }

    if (calm.matches) still();
    tell(top(facing() > 0 ? front : back));
    buildTargets();
    if (name === "look" && !calm.matches) later(0.9, buildTargets); // when the picture is back in its place
  }

  const facing = () => (tag.turns % 2 ? -1 : 1);
  function frontUp(from) {
    if (tag.turns % 2) tag.turns += from < 0 ? -1 : 1;
  }
  function backUp(from) {
    if (!(tag.turns % 2)) tag.turns += from < 0 ? -1 : 1;
  }

  let hinted = "";
  function hint(text, act) {
    const big = moment === "look";
    strip.size.to = big ? 0.78 : 0.6;
    strip.x.to = big ? 12 + 117 : 14 + 90;
    if (hinted === text) return;
    hinted = text;
    put(onStrip, compose("strip", text, { act, size: act ? 28 : 22.5 }));
    if (strip.on && !strip.free) strip.pitch.go += 6;
  }

  function showMinis(on) {
    minisOut = on;
    minis.forEach((m, i) => {
      const first = moment === "first";
      m.x.to = on ? (first ? view.W / 2 + (i - 1) * 88 : view.W - 37 - (2 - i) * 55) : view.W + 60 + i * 56;
    });
  }

  function tear() {
    if (!stub.on) return;
    strip.drop(stubPose(), stub.side);
    stub.on = false;
    strip.yaw.to = Math.PI;
    tag.grip = null;
    tag.low.py += 2.2;
    tag.pitch.go += 5;
    rub.at = now + 0.12;
    cam.sway = 0;
    say("");
    go("look");
    lean();
  }

  /** The stub hangs on by one end while it is torn. */
  function stubPose() {
    const pose = tag.pose();
    const a = clamp(stub.tear.v, 0, 1);
    if (a < 0.004) return { ...pose, shift: [0, STUB_AT] };
    const turn = a * 0.30 * -stub.side;
    const [px, py] = project(pose, stub.side * 148, 388);
    const roll = pose.roll + turn;
    const lx = (0 - stub.side * 148) * pose.s, ly = (STUB_AT - 388) * pose.s;
    return {
      ...pose, roll, curl: 0,
      x: px + lx * Math.cos(roll) - ly * Math.sin(roll), y: py + lx * Math.sin(roll) + ly * Math.cos(roll),
      pitch: pose.pitch - a * 0.25, along: a * 0.004,
    };
  }

  function pick(t, x, y) {
    found = null;
    choose(t, [x, y]);
    for (const o of outlines.values()) if (o.gone === null) o.gone = now;
    go(t.unsure ? "closer" : "price", { t, from: [x, y] });
  }

  function act(id, at = 0) {
    wake(1.2);
    const [what, which] = id.split(":");
    if (what === "start") {
      stub.side = at > 0 ? -1 : 1;
      if (calm.matches) return tear();
      stub.tear.to = 1.1;
      stub.tear.go += 5;
      later(0.15, tear);
    } else if (what === "thing") {
      const b = boxOf(Things.find((t) => t.id === which));
      pick(Things.find((t) => t.id === which), clamp((b.left + b.right) / 2, 20, view.W - 20), clamp(b.bottom, 60, view.line));
    } else if (what === "look") {
      if (moment !== "look" && moment !== "first") go("look");
    } else if (what === "details") {
      if (canTurn()) go("details", { from: at });
    } else if (what === "back") {
      go("price", { from: at });
    } else if (what === "fix") go("fix");
    else if (what === "none") go("thanks", { from: at });
    else if (what === "other") {
      found = { ...thing.others[Number(which)], corrected: true };
      go("price", { from: at });
    } else if (what === "version") {
      const i = Number(which);
      const v = thing.versions[i];
      found = { ...thing, price: v.price, note: "Used, checked December 20" };
      put(front, compose("price", found, { fast: false, chosen: i }));
      tell(top(front));
      buildTargets();
    } else if (what === "theme") dress(which, at);
    if (calm.matches) still();
  }

  // ------------------------------------------------------- words for VoiceOver

  function say(text) {
    said.textContent = text;
  }
  function tell(ink) {
    words.replaceChildren(...(ink ? ink.page.say : []).map(([kind, text]) => Object.assign(document.createElement(kind), { textContent: text })));
    if (ink && ["price", "closer", "thanks"].includes(ink.page.name)) say(ink.page.say.map((s) => s[1]).join(". "));
  }

  /** The real buttons and links, on top of the drawing. */
  let built = [];
  function buildTargets() {
    const old = document.activeElement && targets.contains(document.activeElement) ? document.activeElement.dataset.act : null;
    built = [];
    const add = (id, label, box, more = {}) => {
      const node = document.createElement(more.href ? "a" : "button");
      if (more.href) Object.assign(node, { href: more.href, target: "_blank", rel: "noreferrer" });
      else node.type = "button";
      node.textContent = label;
      node.dataset.act = id;
      if (more.pressed !== undefined) node.setAttribute("aria-pressed", String(more.pressed));
      built.push({ node, box, key: "" });
    };
    const sheet = (pose, side, h) => () => {
      const p = pose();
      const c = [[h.x, h.y], [h.x + h.w, h.y], [h.x, h.y + h.h], [h.x + h.w, h.y + h.h]].map(([x, y]) => project(p, x * side, y));
      const xs = c.map((q) => q[0]), ys = c.map((q) => q[1]);
      return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    };
    const stripBox = sheet(() => strip.pose(), 1, { x: -150, y: -12, w: 300, h: 80 });
    if (moment === "first") add("start", "Turn on the camera", sheet(() => stubPose(), 1, { x: -150, y: -12, w: 300, h: 80 }));
    if (moment === "look") {
      for (const t of inView()) {
        add(`thing:${t.id}`, `${t.label}. See the price`, () => {
          const b = boxOf(t);
          return [Math.max(0, b.left), Math.max(0, b.top), Math.min(view.W, b.right), Math.min(view.line - 12, b.bottom)];
        });
      }
    }
    const list = facing() > 0 ? front : back;
    const ink = top(list);
    if (ink) for (const h of ink.page.hits) add(h.id, h.label, sheet(() => tag.pose(), facing(), h), h);
    if (moment === "details" || moment === "fix") add("back", "Back to the price", sheet(() => tag.pose(), facing(), { x: -30, y: -30, w: 60, h: 50 }));
    if (moment !== "first" && moment !== "look") add("look", "Keep looking", stripBox);
    if (minisOut) {
      for (const m of minis) {
        add(`theme:${m.name}`, `${Themes.all[m.name].name} paper`, () => [m.tag.hole.x - 27, m.tag.hole.y - 12, m.tag.hole.x + 27, m.tag.hole.y + 66], { pressed: m.name === themeName });
      }
    }
    targets.replaceChildren(...built.map((b) => b.node));
    const again = old && built.find((b) => b.node.dataset.act === old);
    if (again) again.node.focus({ preventScroll: true });
    else if (old && built.length) built[0].node.focus({ preventScroll: true });
    placeTargets();
  }
  function placeTargets() {
    for (const b of built) {
      const [l, u, r, d] = b.box().map(Math.round);
      const key = `${l} ${u} ${r} ${d}`;
      if (key === b.key) continue;
      b.key = key;
      b.node.style.transform = `translate(${l}px, ${u}px)`;
      b.node.style.width = `${Math.max(0, r - l)}px`;
      b.node.style.height = `${Math.max(0, d - u)}px`;
    }
  }

  // ------------------------------------------------------------------- touch

  let touch = null;
  const spotOf = (e) => {
    const r = stage.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const within = (p, [half, up, low]) => p && Math.abs(p[0]) <= half + 4 && p[1] >= up - 6 && p[1] <= low + 6;

  function grab(x, y) {
    if (minisOut) {
      for (const m of minis) {
        const p = unproject(m.tag.pose(), x, y);
        if (p && Math.abs(p[0]) < 175 && p[1] > -90 && p[1] < 430) return { what: "mini", mini: m, at: p, id: `theme:${m.name}` };
      }
    }
    if (strip.on) {
      const p = unproject(strip.pose(), x, y);
      if (within(p, [150, -16, 72])) return { what: "strip", at: p, id: moment === "look" ? null : "look" };
    }
    if (stub.on) {
      const p = unproject(tag.pose(), x, y);
      if (within(p, [150, 388, 470])) return { what: "stub", at: p, id: "start" };
    }
    const p = unproject(tag.pose(), x, y);
    if (within(p, [150, -34, 390])) {
      const side = facing();
      const ink = top(side > 0 ? front : back);
      const h = ink && ink.page.hits.find((q) => p[0] * side >= q.x && p[0] * side <= q.x + q.w && p[1] >= q.y && p[1] <= q.y + q.h);
      const turnTo = moment === "price" && canTurn() ? "details" : moment === "details" ? "back" : null;
      return { what: "tag", at: p, id: h ? h.id : turnTo, href: h && h.href };
    }
    if (Math.abs(line.at(x)[1] - y) < 15) return { what: "line" };
    if (moment === "look") {
      const t = thingAt(x, y);
      return { what: "picture", thing: t, id: t ? `thing:${t.id}` : null };
    }
    return { what: "picture", id: null };
  }

  function down(x, y) {
    touch = { x, y, x0: x, y0: y, at: now, real: performance.now(), moved: false, trail: [[x, y, performance.now()]], ...grab(x, y) };
    if (touch.what === "tag" || touch.what === "stub") {
      const far = clamp(touch.at[1] / 388, 0, 1);
      tag.push = { yaw: clamp(((x - tag.hole.x) / (150 * tag.size.v)) * 0.16, -0.18, 0.18), pitch: -(far - 0.25) * 0.16 };
      tag.along.go -= 0.004 * far;
    }
    if (touch.what === "mini") touch.mini.tag.grip = { at: touch.at, x, y, x0: x, y0: y };
    if (touch.what === "strip") strip.push = -0.3;
    if (touch.thing) outlines.get(touch.thing.id).wide.to = 1.6;
    if (touch.what === "picture" && moment === "look") touch.home = cam.x.v;
    wake();
  }

  function slide(x, y) {
    if (!touch) return;
    Object.assign(touch, { x, y });
    touch.trail.push([x, y, performance.now()]);
    if (touch.trail.length > 8) touch.trail.shift();
    const dx = x - touch.x0, dy = y - touch.y0;
    if (!touch.moved && Math.hypot(dx, dy) > 8) {
      touch.moved = true;
      if (touch.what === "tag") {
        tag.push = { yaw: 0, pitch: 0 };
        tag.guide = null;
        const side = Math.sign(touch.x0 - tag.hole.x) || 1;
        const edge = Math.abs(touch.x0 - tag.hole.x) > 84 * tag.size.v;
        const inward = Math.sign(dx) === -side && Math.abs(dx) > Math.abs(dy) * 1.1;
        tag.grip = { at: touch.at, x, y, x0: touch.x0, y0: touch.y0, side, turning: edge && inward && canTurn() };
      }
      if (touch.what === "stub") tag.grip = { at: touch.at, x, y, x0: touch.x0, y0: touch.y0 };
      if (touch.what === "strip" || touch.what === "line") line.grip = { x0: touch.x0, x, y };
      if (touch.thing) outlines.get(touch.thing.id).wide.to = 1;
    }
    if (!touch.moved) return;
    for (const g of [tag.grip, line.grip, touch.mini && touch.mini.tag.grip]) if (g) Object.assign(g, { x, y });
    if (touch.what === "stub") {
      stub.side = touch.x0 > view.W / 2 ? -1 : 1;
      stub.tear.to = clamp(Math.hypot(dx, dy) / 92, 0, 1);
      if (Math.hypot(dx, dy) > 88) {
        touch = null;
        tear();
      }
    }
    if (touch && touch.what === "picture" && moment === "look") {
      // As if the phone was turned. What hangs from the line feels it.
      const to = keepInside({ k: view.least, x: touch.home - dx / view.least, y: cam.y.to }).x;
      cam.x.to = to;
      home = to;
    }
    wake();
  }

  function speedOf(t) {
    const last = t.trail[t.trail.length - 1];
    const first = t.trail.find((p) => last[2] - p[2] < 90) || last;
    const dt = Math.max(8, last[2] - first[2]) / 1000;
    return [(last[0] - first[0]) / dt, (last[1] - first[1]) / dt];
  }

  function up() {
    if (!touch) return;
    const t = touch;
    touch = null;
    const [vx, vy] = speedOf(t);
    tag.push = { yaw: 0, pitch: 0 };
    strip.push = 0;
    if (t.thing) outlines.get(t.thing.id).wide.to = 1;
    for (const m of minis) m.tag.grip = null;
    line.grip = null;
    const grip = tag.grip;
    tag.grip = null;
    if (stub.on) stub.tear.to = 0;
    wake(1);

    if (t.moved) {
      if (t.what === "tag" && grip) {
        const was = tag.turns;
        if (grip.turning) tag.turns = Math.round((tag.yaw.v + tag.yaw.go * 0.09) / Math.PI);
        else if (Math.abs(vx) > 620 && Math.abs(vx) > Math.abs(vy) * 1.3) {
          tag.yaw.go += clamp(vx * 0.012, -16, 16);
          tag.turns += canTurn() ? Math.sign(vx) : 2 * Math.sign(vx);
        }
        turned(was);
      }
      if (t.what === "picture" && moment === "look") {
        home = keepInside({ k: view.least, x: cam.x.to - (vx * 0.16) / view.least, y: cam.y.to }).x;
        cam.x.to = home;
        later(calm.matches ? 0 : 0.35, () => {
          buildTargets();
          prepare();
        });
      }
      if (calm.matches) still();
      return;
    }

    // A tap. Whatever was hit moves, from where it was hit.
    const side = t.at ? Math.sign(t.x - tag.hole.x) || 1 : 1;
    if (t.what === "tag") tag.hit((t.x - tag.hole.x) / tag.size.v, t.at[1], tag.size.v < 0.4 ? 1.5 : 1);
    if (t.what === "strip") strip.hit(t.at[0]);
    if (t.what === "mini") t.mini.tag.hit(t.at[0], t.at[1], 1.4);
    if (t.what === "line") {
      const [a, b] = line.near(t.x);
      for (const p of [a, b]) p.py -= p.w * 3;
    }
    if (t.what === "picture") {
      const [a, b] = line.near(t.x);
      for (const p of [a, b]) p.py += p.w * 0.8;
      if (t.thing) return pick(t.thing, t.x, t.y);
      if (moment === "look") miss(t.x, t.y);
      else tag.hit(side * -40, 260, 0.35);
      if (calm.matches) still();
      return;
    }
    if (t.href) window.open(t.href, "_blank", "noopener");
    else if (t.id) act(t.id, t.what === "mini" ? t.x - view.W / 2 : side);
    else if (calm.matches) still();
  }

  function turned(was) {
    if ((was - tag.turns) % 2 === 0) return;
    if (tag.turns % 2) {
      if (canTurn()) go("details");
      else tag.turns = was;
    } else if (moment === "details" || moment === "fix") go("price");
  }

  /** Nothing there: the tag shakes its head, and the strip says what helps. */
  function miss(x, y) {
    missed = { x, y, at: now, mesh: null };
    hint("Move closer to one thing");
    tag.yaw.go += 11;
    later(0.16, () => { tag.yaw.go -= 17; });
    queue = queue.filter((q) => q.name !== "hint");
    queue.push({ at: now + 2.4, name: "hint", run: () => { missed = null; hint("Tap a thing to see its price"); } });
    wake(1);
  }

  let touched = -1000;
  stage.addEventListener("pointerdown", (e) => {
    if (!e.isPrimary || e.button > 0) return;
    touched = performance.now();
    down(...spotOf(e));
  });
  window.addEventListener("pointermove", (e) => {
    if (e.isPrimary) slide(...spotOf(e));
  });
  window.addEventListener("pointerup", (e) => {
    if (!e.isPrimary || !touch) return;
    touched = performance.now();
    up();
  });
  window.addEventListener("pointercancel", () => {
    if (touch) touch.moved = true;
    up();
  });
  stage.addEventListener("dragstart", (e) => e.preventDefault());
  // The keyboard and VoiceOver click without touching. A finger was already heard above.
  stage.addEventListener("click", (e) => {
    const node = e.target.closest("[data-act]");
    if (performance.now() - touched < 700) {
      e.preventDefault();
      return;
    }
    if (!node || node.href) return;
    act(node.dataset.act, 0);
  });
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") act(moment === "details" || moment === "fix" ? "back" : "look");
  });

  /** The tags hang true when the phone leans. iOS asks first, and "no" is fine. */
  async function lean() {
    if (calm.matches || typeof DeviceOrientationEvent === "undefined") return;
    try {
      if (DeviceOrientationEvent.requestPermission && (await DeviceOrientationEvent.requestPermission()) !== "granted") return;
      window.addEventListener("deviceorientation", (e) => {
        if (e.gamma === null || Math.abs(e.beta) > 120) return;
        leaning = Math.sin((e.gamma * Math.PI) / 180) * Math.abs(Math.sin((e.beta * Math.PI) / 180));
      });
    } catch {
      // No sensor here. A finger still moves everything.
    }
  }

  // -------------------------------------------------------------------- time

  let lastPan = 0;
  function step(dt) {
    now += dt;
    for (let i = 0; i < queue.length; i++) {
      if (queue[i].at <= now) {
        const [q] = queue.splice(i--, 1);
        q.run();
      }
    }
    move(dt);
  }

  let leant = 0;
  function move(dt) {
    leant += (leaning - leant) * Math.min(1, dt * 9);
    const wasX = cam.x.v * cam.k.v;
    for (const s of [cam.x, cam.y, cam.k, veil, glass.r, glass.x, glass.y, tagX, face.x, face.y, face.k, pencil.near, pencil.lean, eyes.x, eyes.y, eyes.wide, eyes.smile, eyes.round, stub.tear]) pull(s, dt);
    for (const o of outlines.values()) pull(o.wide, dt);
    const looking = moment === "look" && !calm.matches;
    if (looking) {
      cam.clock += dt;
      cam.sway += (1 - cam.sway) * dt * 1.5;
    }
    // The picture moves, so the phone moved, so what hangs in front of it lags behind.
    const pan = (cam.x.v * cam.k.v - wasX) / dt;
    const push = looking ? clamp((pan - lastPan) / dt / 2700, -1.4, 1.4) * 0.16 : 0;
    lastPan = pan;
    const g = leant + push;

    const holding = anchor();
    line.move(dt, g);
    tag.move(dt, tied.kind === "line" ? g : leant);
    if (strip.on) strip.move(dt, line, g);
    for (const m of minis) {
      pull(m.x, dt);
      if (shown(m)) m.tag.move(dt, g);
    }
    // The string is pulled in as the tag comes near, and never pushes it.
    if (tag.long > longTo || tag.guide) {
      const [ax, ay] = anchorPoint();
      const far = Math.hypot(tag.hole.x - ax, tag.hole.y - ay) - tag.loop;
      tag.long = tag.guide ? Math.max(longTo, far + 2) : Math.max(longTo, tag.long - dt * 900);
    } else tag.long += Math.min(longTo - tag.long, dt * 900);
    for (let i = 0; i < 9; i++) {
      line.tie();
      tag.tie(holding);
      if (strip.on) strip.tie(line);
      for (const m of minis) if (shown(m)) m.tag.tie({ line, x: m.x.v });
    }
  }
  const shown = (m) => m.x.v < view.W + 40;

  /** With reduced motion nothing travels: everything is simply there. */
  function still() {
    for (let i = 0; i < 700; i++) move(STEP);
    for (const t of [tag, ...minis.map((m) => m.tag)]) t.guide = null;
    if (!tag.grip) {
      const [ax, ay] = anchorPoint();
      tag.long = longTo;
      const x = tied.kind === "thing" ? tag.hole.x : ax;
      tag.put(x, tied.kind === "thing" ? tag.hole.y : ay + longTo + tag.loop, [ax, ay]);
    }
    wake(0.2);
  }

  const written = (ink) => (calm.matches ? 99 : now - ink.at);

  /** Why the next frame has to be drawn, or nothing when all is still. */
  function restless() {
    if (now < awake || touch) return "touched";
    if (queue.length) return "something due soon";
    if (moment === "look" && !calm.matches) return "the camera";
    if (tag.speed() > 1.2) return "the tag";
    if (line.speed() > 1.2) return "the line";
    if (strip.on && strip.speed() > 1.5) return "the strip";
    if (minis.some((m) => (shown(m) && m.tag.speed() > 1.5) || Math.abs(m.x.to - m.x.v) > 0.5)) return "the colour tags";
    if ([cam.x, cam.y, veil, glass.r].some((s) => Math.abs(s.to - s.v) > 0.02) || Math.abs(cam.k.to - cam.k.v) > 0.0002) return "the picture";
    if ([...front, ...back, ...onStrip].some((i) => i.gone !== null || written(i) < i.page.end + 0.3)) return "the pencil";
    return "";
  }

  // ------------------------------------------------------------------- mood

  /** Where the tag looks, and what it thinks of that. */
  function feel() {
    let at = null, smile = 0.45, round = 0, wide = 0;
    const ink = top(front);
    if (touch && !(touch.what === "tag" && touch.at && touch.at[1] < 90 && !touch.moved)) at = [touch.x, touch.y];
    else if (missed) {
      at = [missed.x, missed.y];
      smile = -0.2;
    } else if (pencil.busy) {
      at = [pencil.x, pencil.y];
      smile = 0.15;
    } else if (moment === "look" && !calm.matches) {
      const seen = inView();
      const t = seen[Math.floor(now / 2.1) % Math.max(1, seen.length)];
      if (t) at = onScreen(outlines.get(t.id).points.middle);
    } else if (moment === "closer") at = [glass.x.v, glass.y.v];
    else if (ink && moment === "price" && written(ink) < ink.page.end + 1.8) smile = 1;
    if (moment === "closer") {
      round = 1;
      wide = 1;
    }
    if (moment === "thanks") smile = 1;
    const f = project(tag.pose(), face.x.v, face.y.v);
    const dx = at ? at[0] - f[0] : 0, dy = at ? at[1] - f[1] : 0;
    const far = Math.hypot(dx, dy) || 1;
    const k = Math.min(1, far / 90) / far;
    eyes.x.to = dx * k;
    eyes.y.to = dy * k;
    eyes.smile.to = smile;
    eyes.round.to = round;
    eyes.wide.to = wide;
    const want = ink && ink.page.face;
    // On its way home the face waits until the words are rubbed out, so it never slides across them.
    const waits = moment === "look" && front.some((i) => i.gone !== null && wear(i) < 0.8);
    if (want && !waits) for (const key of ["x", "y", "k"]) face[key].to = want[key];
    if (calm.matches) return;
    if (now > eyes.blink + 0.16) eyes.blink = now + 1.8 + Math.random() * 3.4;
    if (now > eyes.blink - 0.05) wake(0.1);
  }
  const blinking = () => {
    const k = (now - eyes.blink) / 0.15;
    return !calm.matches && k > 0 && k < 1 ? Math.sin(k * Math.PI) : 0;
  };

  // -------------------------------------------------------------- the pencil

  const pencil = { x: 460, y: 700, near: spring(0, 17, 1), lean: spring(0.9, 14, 0.5), tip: [300, 600], busy: false };
  function guidePencil() {
    const side = facing() > 0 ? 1 : -1;
    const ink = top(side > 0 ? front : back);
    const strokes = ink ? ink.page.path : [];
    const t = ink ? written(ink) : 99;
    let tip = null;
    pencil.busy = false;
    if (strokes.length && t < strokes[strokes.length - 1].t1 + 0.05) {
      let i = strokes.findIndex((s) => s.t1 >= t);
      if (i < 0) i = strokes.length - 1;
      const s = strokes[i];
      const local = (points, k) => {
        const n = clamp(k, 0, 1) * (points.length - 1);
        const a = points[Math.floor(n)], b = points[Math.ceil(n)];
        return [mix(a[0], b[0], n % 1), mix(a[1], b[1], n % 1)];
      };
      let p;
      let lift = 0;
      if (t >= s.t0) p = local(s.points, (t - s.t0) / Math.max(0.01, s.t1 - s.t0));
      else {
        // Between two strokes it is lifted and set down again.
        const last = strokes[i - 1];
        const from = last ? last.t1 : 0;
        const k = clamp((t - from) / Math.max(0.01, s.t0 - from), 0, 1);
        const e = k * k * (3 - 2 * k);
        const a = last ? local(last.points, 1) : s.points[0];
        p = [mix(a[0], s.points[0][0], e), mix(a[1], s.points[0][1], e)];
        lift = Math.sin(k * Math.PI) * Math.min(6, (s.t0 - from) * 50);
      }
      tip = project(tag.pose(), p[0] * side, p[1]);
      tip[0] += lift * 0.4;
      tip[1] -= lift;
      pencil.busy = true;
    }
    pencil.near.to = tip ? 1 : 0;
    if (tip) {
      const vx = tip[0] - pencil.tip[0];
      pencil.lean.to = 0.92 - clamp(vx * 0.03, -0.16, 0.16);
      pencil.tip = tip;
    } else pencil.lean.to = 0.5;
    const n = clamp(pencil.near.v, 0, 1);
    const e = tip ? 1 - (1 - n) ** 2 : n;
    pencil.x = mix(view.W + 60, pencil.tip[0], e);
    pencil.y = mix(view.line - 60, pencil.tip[1], e) - (tip ? 0 : Math.sin(n * Math.PI) * 26);
  }

  // ----------------------------------------------------------------- drawing

  /** The two strands through the hole, and where they meet above the paper. */
  function strands(t, pose, wide) {
    const k = t.knot || null;
    const up = k ? [k.x, k.y] : line.at(t === tag ? tagX.v : minis.find((m) => m.tag === t).x.v);
    const rim = project(pose, 0, 0);
    const edge = project(pose, 0, -34);
    const s = pose.s;
    const side = Math.cos(pose.yaw) >= 0 ? 1 : -1;
    const bow = 5.5 * s;
    const front_ = [[rim[0] + 1 * s, rim[1] + 4.6 * s], [mix(rim[0], edge[0], 0.5) + bow * 0.55, mix(rim[1], edge[1], 0.5)], [edge[0] + bow * 0.4, edge[1]], up];
    const back_ = [[rim[0] - 1 * s, rim[1] - 3 * s], [mix(rim[0], edge[0], 0.5) - bow * 0.75, mix(rim[1], edge[1], 0.5)], [edge[0] - bow * 0.55, edge[1]], up];
    return { front: smooth(front_), back: smooth(back_), up, side, wide };
  }
  /** A soft line through a few points. */
  function smooth(p, parts = 7) {
    const out = [];
    for (let i = 0; i < p.length - 1; i++) {
      const [a, b, c, d] = [p[Math.max(0, i - 1)], p[i], p[i + 1], p[Math.min(p.length - 1, i + 2)]];
      for (let j = 0; j < parts; j++) {
        const t = j / parts;
        out.push([0, 1].map((q) => 0.5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t * t + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t ** 3)));
      }
    }
    out.push(p[p.length - 1]);
    return out;
  }
  function knot(x, y, w, colors) {
    paint.twine(smooth([[x - w * 1.25, y + w * 0.9], [x - w * 0.5, y - w * 0.75], [x + w * 0.9, y - w * 0.3], [x + w * 0.75, y + w * 0.9]], 4), w * 1.1, colors, { shadow: 0.3 });
    paint.twine(smooth([[x - w * 1.3, y - w * 0.35], [x, y + w * 0.75], [x + w * 1.35, y - w * 0.5]], 4), w * 1.1, colors, { shadow: 0, start: 7 });
  }

  function drawInks(list, pose, side, colors, wearing = true) {
    const seen = Math.cos(pose.yaw) >= 0 ? 1 : -1;
    for (const ink of list) {
      const w = wearing ? wear(ink) : 0;
      if (w >= 1) continue;
      const how = { write: written(ink), wear: w };
      if (side === seen) paint.ink(pose, side, colors, ink.page, how);
      else paint.ink(pose, side, colors, ink.page, { ...how, alpha: 0.028 * (1 - w), ghost: true }); // It shows through a little.
    }
  }

  function drawFace(pose, colors, where, mine) {
    if (Math.cos(pose.yaw) < 0.05) return;
    paint.ink(pose, 1, colors, { lines: paint.quickLines(drawnFace(where, mine)) }, { worn: 0.35 });
  }

  function draw() {
    const colors = theme();
    const f = flat();
    const slow = flat(0.05); // The outlines follow the picture a moment late.
    const gone = rub.at === null ? 0 : calm.matches ? 1 : clamp((now - rub.at) / 0.95, 0, 1);

    photo.style.transform = `translate3d(${f[1]}px, ${f[2]}px, 0) scale(${f[0]})`;
    paint.begin(view.W, view.H);
    if (gone < 1) paint.wall(colors, gone);

    // Outlines: on the wall of the first visit, and then on the picture.
    const pencilColor = colors.wallPencil.map((v, i) => mix(v, colors.mark[i], clamp(gone * 1.6 - 0.3, 0, 1)));
    for (const o of outlines.values()) {
      const w = o.gone === null ? 0 : clamp((now - o.gone) / 0.22, 0, 1);
      if (w >= 1) continue;
      const k = calm.matches ? 1 : clamp((now - o.from) / (moment === "first" ? 0.95 : 0.42), 0, 1);
      paint.onPicture(o.mesh, slow, colors, { color: pencilColor, write: k * k * (3 - 2 * k), wear: calm.matches && w ? 1 : w, wide: o.wide.v, under: 0.6 * gone, press: 1 });
    }

    const pull_ = chosen && chosen.gone !== null ? clamp((now - chosen.gone) / 0.22, 0, 1) : 0;
    const r = glass.r.v;
    if (veil.v > 0.005 && chosen) {
      const shapes = [{ points: chosen.points, flat: f }];
      if (r > 2) shapes.push({ points: ring(0, 0, 2, 2).slice(0, 60).map((_, i) => [Math.cos(i * 0.1047) * r, Math.sin(i * 0.1047) * r]), flat: [1, glass.x.v, glass.y.v] });
      // Overlapping shapes would cancel out, so each has a bit of its own.
      paint.veil(colors, veil.v, shapes);
    }
    const edge = f[2] + window.Photo.h * f[0];
    if (edge < view.H && moment !== "first") paint.wall(colors, 0, edge);
    if (chosen && pull_ < 1) {
      const k = calm.matches ? 1 : clamp((now - chosen.at) / 0.26, 0, 1);
      paint.onPicture(chosen.mesh, f, colors, { write: 1 - (1 - k) ** 2, wear: pull_, under: 0.6 });
    }

    if (missed) {
      const k = calm.matches ? 1 : clamp((now - missed.at) / 0.22, 0, 1);
      const w = clamp((now - missed.at - 1.2) / 0.3, 0, 1);
      if (!missed.mesh) missed.mesh = paint.lines([{ points: ring(0, 0, 40, 38, 5), w: 3.2, press: 1, t0: 0, t1: 1, seed: 31, wobble: 0.8 }]);
      if (w < 1) paint.onPicture(missed.mesh, [1, missed.x, missed.y], colors, { write: k, wear: w });
    }

    // The closer look: inside this circle everything is larger.
    if (r > 2) {
      const gx = glass.x.v, gy = glass.y.v;
      const big = 1.85;
      lens.style.visibility = "visible";
      lens.style.transform = `translate3d(${gx - LENS}px, ${gy - LENS}px, 0) scale(${r / LENS})`;
      const s = f[0] * big * (LENS / r);
      const px = (gx - f[1]) / f[0], py = (gy - f[2]) / f[0];
      lensPhoto.style.transform = `translate(${LENS - px * s}px, ${LENS - py * s}px) scale(${s})`;
      const m = paint.quickLines([{ points: ring(gx, gy, r * 2.06, r * 2.06, 3).map(([x, y]) => {
        const d = Math.hypot(x - gx, y - gy) || 1;
        const q = r + 2.2 + (d - r) * 0.10;
        return [gx + ((x - gx) / d) * q, gy + ((y - gy) / d) * q];
      }), w: 5, press: 1.15, seed: 14, wobble: 1 }]);
      paint.onPicture(m, [1, 0, 0], colors, { under: 0.6 });
    } else if (lens.style.visibility !== "hidden") lens.style.visibility = "hidden";

    // ---- the line and what hangs from it
    const points = line.nodes.map((p) => [p.x, p.y]);
    paint.twine(points, 3.4, colors, { drop: [2, 6] });

    for (const m of minis) {
      if (!shown(m)) continue;
      const own = Themes.all[m.name];
      const pose = m.tag.pose();
      const s = strands(m.tag, pose, 1.8);
      if (!m.ink) m.ink = write(paint, 0.55, "mini", own.name);
      paint.shadow(pose, TAG, colors, 20, 0.30);
      paint.twine(s.back, 1.8, colors, { shadow: 0 });
      paint.paper(pose, TAG, own, { fine: false });
      paint.ink(pose, Math.cos(pose.yaw) >= 0 ? 1 : -1, own, m.ink);
      if (m.name === themeName) drawFace(pose, own, m.ink.face, { lookX: eyes.x.v * 0.4, lookY: -0.5, open: 1 - blinking(), wide: 0, smile: 0.7, round: 0 });
      paint.twine(s.front, 1.8, colors, { shadow: 0.25, drop: [0.8, 1.4] });
    }

    if (strip.on) {
      const pose = strip.pose();
      paint.shadow(pose, STUB, colors, strip.free ? 34 : 13, 0.34);
      paint.paper(pose, STUB, colors, { fill: 1 });
      drawStubFront(pose, colors);
      drawInks(onStrip, pose, -1, colors);
      if (!strip.free) {
        // The line goes in at one hole and out at the other.
        for (const side of [-1, 1]) {
          const x = strip.x.v + side * strip.half, end = strip.x.v + side * 151 * strip.size.v;
          const part = [];
          for (let i = 0; i <= 4; i++) part.push(line.at(mix(x, end, i / 4)));
          paint.twine(side < 0 ? part.reverse() : part, 3.4, colors, { shadow: 0.3, drop: [0.8, 1.6], start: 3 });
        }
      }
    }

    // ---- the tag
    const pose = tag.pose();
    const wide = mix(2, 3.6, clamp((pose.s - 0.2) / 0.7, 0, 1));
    const s = strands(tag, pose, wide);
    const lift = moment === "first" ? 24 : 18;
    // A string that goes down to the line hangs behind the tag, so it never crosses the words.
    const rope = tag.rope.map((p) => [p.x, p.y]);
    const behind = rope[0][1] > tag.hole.y;
    const drawRope = () => paint.twine(smooth(rope, 4), wide, colors, { drop: [4, 9] });
    if (behind) drawRope();
    paint.shadow(pose, TAG, colors, lift, 0.36);
    if (stub.on) {
      const sp = stubPose();
      paint.shadow(sp, STUB, colors, lift, 0.36);
      paint.paper(sp, STUB, colors, { fill: 1 });
      drawStubFront(sp, colors);
    }
    paint.twine(s.back, wide, colors, { shadow: 0 });
    paint.paper(pose, TAG, colors);
    drawInks(back, pose, -1, colors);
    drawInks(front, pose, 1, colors);
    drawFace(pose, colors, { x: face.x.v, y: face.y.v, k: face.k.v }, {
      lookX: eyes.x.v, lookY: eyes.y.v, open: 1 - blinking(), wide: eyes.wide.v, smile: eyes.smile.v, round: eyes.round.v,
    });
    paint.twine(s.front, wide, colors, { shadow: 0.36, drop: [1.6, 3] });
    if (!behind) drawRope();
    knot(s.up[0], s.up[1], wide, colors);
    if (tied.kind === "thing") knot(rope[0][0], rope[0][1], wide, colors);

    if (pencil.near.v > 0.01 && !calm.matches) paint.pencil(pencil.x, pencil.y, pencil.lean.v, 1, colors);
  }

  let stubInk = null;
  function drawStubFront(pose, colors) {
    if (!stubInk) stubInk = compose("stub");
    if (Math.cos(pose.yaw) >= 0) paint.ink(pose, 1, colors, stubInk, { pencil: colors.onAccent });
  }

  function tidy() {
    for (const list of [front, back, onStrip]) {
      while (list.length && list[0].gone !== null && wear(list[0]) >= 1) paint.forget(list.shift().page);
    }
    if (chosen && chosen.gone !== null && now - chosen.gone > 0.4) {
      paint.drop(chosen.mesh);
      chosen = null;
    }
  }

  /** Once for every picture: where to look, where the circle and the pencil go. */
  function think() {
    if (moment === "closer") {
      // The circle wanders over the thing, as you would with a magnifier.
      const b = boxOf(thing);
      const t = now * 1.7;
      const l = Math.max(b.left, 20), r = Math.min(b.right, view.W - 20), u = Math.max(b.top, 30), d = Math.min(b.bottom, view.H * 0.42);
      glass.x.to = clamp(mix(l, r, 0.5 + 0.34 * Math.sin(t * 1.3)), LENS + 8, view.W - LENS - 8);
      glass.y.to = clamp(mix(u, d, 0.45 + 0.30 * Math.sin(t * 2.1 + 1)), LENS + 14, view.H);
    }
    feel();
    guidePencil();
  }

  let past = 0;
  let extra = 0;
  let quiet = false;
  function tick(time) {
    requestAnimationFrame(tick);
    const dt = Math.min(0.05, (time - past) / 1000 || 0);
    past = time;
    if (!restless()) {
      // Asleep. Only the clock goes on, for the next blink.
      now += dt;
      if (!quiet) placeTargets();
      quiet = true;
      if (!calm.matches && now > eyes.blink) wake(0.2);
      return;
    }
    quiet = false;
    extra += dt;
    let n = 0;
    while (extra >= STEP && n++ < 14) {
      extra -= STEP;
      step(STEP);
    }
    think();
    tidy();
    draw();
    if ((frames = (frames + 1) % 6) === 0) placeTargets();
  }
  let frames = 0;

  // ------------------------------------------------------------------- begin

  function fit() {
    const r = stage.getBoundingClientRect();
    view.W = r.width || 402;
    view.H = r.height || 874;
    view.safe = find("inset").offsetHeight;
    view.dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1));
    view.least = Math.max((view.H + 26) / window.Photo.h, (view.W + 26) / window.Photo.w);
    view.line = view.H - 122 - Math.max(0, view.safe - 20);
    canvas.width = Math.round(view.W * view.dpr);
    canvas.height = Math.round(view.H * view.dpr);
    line.fit(view.W, view.line);
    place();
  }

  /** Puts everything where it belongs at once: at the start, and when the screen changes. */
  function place() {
    if (moment === "first" || moment === "look") aim(homeView(), true);
    if (moment === "first") {
      const p = spot("first");
      tied = { kind: "top" };
      tag.size.v = tag.size.to = p.s;
      longTo = tag.long = Math.max(10, p.y - 50 * p.s + 40);
      tag.put(view.W / 2, p.y, [view.W / 2, -40]);
      tag.rest.yaw = p.yaw;
      tag.yaw.v = p.yaw;
      for (const m of minis) m.placed = false;
    } else if (moment === "look") {
      tagX.to = view.W - 58;
    } else {
      settle(moment, frame(thing, moment));
    }
    showMinis(minisOut);
    minis.forEach((m) => {
      if (m.placed) return;
      m.placed = true;
      m.x.v = m.x.to;
      const [x, y] = line.at(m.x.v);
      m.tag.put(x, y + m.tag.loop);
      m.tag.turns = 0;
    });
    if (strip.on) strip.free = true;
    wake(1);
  }

  const MOMENTS = {
    first: [],
    tear: ["start"],
    look: ["start", 2.6],
    price: ["start", 2.6, `thing:${(Things.find((t) => !t.unsure) || Things[0]).id}`],
    closer: ["start", 2.6, `thing:${(Things.find((t) => t.unsure) || Things[0]).id}`],
    range: ["start", 2.6, `thing:${(Things.find((t) => t.unsure) || Things[0]).id}`, 2],
    narrow: ["start", 2.6, `thing:${(Things.find((t) => t.unsure) || Things[0]).id}`, 4.5, "version:1"],
    details: ["start", 2.6, `thing:${(Things.find((t) => !t.unsure) || Things[0]).id}`, 2.5, "details"],
    fix: ["start", 2.6, `thing:${(Things.find((t) => !t.unsure) || Things[0]).id}`, 2.5, "details", 1.5, "fix"],
    dress: [0.5, "theme:kraft"],
    thanks: ["start", 2.6, `thing:${(Things.find((t) => !t.unsure) || Things[0]).id}`, 2.5, "details", 1.5, "fix", 1.5, "none"],
  };
  function run(seconds) {
    for (let i = 0; i < Math.round(seconds / STEP); i++) {
      step(STEP);
      if (i % 4 === 3) think();
    }
    tidy();
  }

  function begin() {
    dressPage();
    paint = makePainter(canvas);
    if (!paint) {
      stage.textContent = "This sketch needs a browser with WebGL.";
      return;
    }
    // A phone may take the drawing surface away while the page is in the background.
    canvas.addEventListener("webglcontextlost", (e) => e.preventDefault());
    canvas.addEventListener("webglcontextrestored", () => location.reload());
    fit();
    layOutlines();
    front.push({ page: compose("first"), at: -9, gone: null });
    tell(top(front));
    showMinis(true);
    place();
    buildTargets();
    window.addEventListener("resize", fit);
    if (calm.matches) still();

    const still_ = asked.map((a) => /^(\w+)(?:@([\d.]+))?$/.exec(a)).find((m) => m && MOMENTS[m[1]]);
    if (still_) {
      run(2);
      for (const item of MOMENTS[still_[1]]) {
        if (typeof item === "number") run(item);
        else act(item, 1);
      }
      run(Number(still_[2] || 3));
      draw();
      placeTargets();
    } else requestAnimationFrame(tick);
    window.pricey = { run, draw, act, state: () => ({ moment, now, thing: thing && thing.id, found: found && found.price, theme: themeName, tag: tag.pose(), stub: stub.on, busy: restless(), hint: hinted, targets: built.map((b) => [b.node.dataset.act, ...b.key.split(" ").map(Number)]) }), finish: () => paint.gl.readPixels(0, 0, 1, 1, paint.gl.RGBA, paint.gl.UNSIGNED_BYTE, new Uint8Array(4)) };
    document.documentElement.dataset.ready = "yes";
  }

  const seen = new Promise((done) => {
    photo.onload = done;
    photo.onerror = () => {
      stage.classList.add("no-photo");
      done();
    };
    photo.src = lensPhoto.src = Scene.src;
  });
  Promise.allSettled([seen, document.fonts.load("400 20px Klee"), document.fonts.load("600 20px Klee")]).then(begin);
})();
