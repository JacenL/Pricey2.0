// How paper hangs and moves. Worked out 240 times a second, in points on the screen.
// Nothing here is a recorded animation: a push goes in, and the string and the air do the rest.
(() => {
  "use strict";

  const { clamp, mix } = window.Hand;
  const GRAVITY = 2700;
  const TURN = Math.PI;

  const spring = (v, speed, damping) => ({ v, to: v, go: 0, k: speed * speed, c: 2 * damping * speed });
  function pull(s, dt) {
    s.go += ((s.to - s.v) * s.k - s.go * s.c) * dt;
    s.v += s.go * dt;
  }
  const point = (x, y, w) => ({ x, y, px: x, py: y, w });

  function drift(p, dt, gx, gy, air) {
    const vx = (p.x - p.px) * (1 - air * dt);
    const vy = (p.y - p.py) * (1 - air * dt);
    p.px = p.x;
    p.py = p.y;
    p.x += vx + gx * dt * dt;
    p.y += vy + gy * dt * dt;
  }

  /** Keeps two points at a distance. A slack one may be nearer. */
  function hold(a, b, distance, slack) {
    const dx = b.x - a.x, dy = b.y - a.y;
    const d = Math.sqrt(dx * dx + dy * dy) || 1e-6;
    if (slack && d <= distance) return;
    const share = (d - distance) / d / (a.w + b.w);
    a.x += dx * share * a.w;
    a.y += dy * share * a.w;
    b.x -= dx * share * b.w;
    b.y -= dy * share * b.w;
  }

  // ------------------------------------------------------- the line across the screen

  class Line {
    constructor() {
      this.nodes = Array.from({ length: 21 }, () => point(0, 0, 1));
      this.grip = null;
      this.fit(402, 700);
    }
    fit(width, y) {
      this.left = -16;
      this.right = width + 16;
      this.y = y;
      const n = this.nodes.length - 1;
      this.link = ((this.right - this.left) / n) * 1.0006;
      this.nodes.forEach((p, i) => {
        p.x = p.px = mix(this.left, this.right, i / n);
        p.y = p.py = y + 14 * Math.sin((i / n) * Math.PI);
        p.w = i === 0 || i === n ? 0 : 1;
      });
    }
    /** The two nodes around a place, and how far it is between them. */
    near(x) {
      const at = this.along(x), i = Math.floor(at);
      return [this.nodes[i], this.nodes[i + 1], at - i];
    }
    /** A place on the line, counted in nodes. */
    along(x) {
      const n = this.nodes.length - 1;
      return clamp(((x - this.left) / (this.right - this.left)) * n, 0, n - 0.001);
    }
    at(x) {
      const at = this.along(x), i = Math.floor(at), k = at - i;
      const a = this.nodes[i], b = this.nodes[i + 1];
      return [mix(a.x, b.x, k), mix(a.y, b.y, k)];
    }
    /** Something hangs from the line at x: it holds on, and pulls the line down. */
    carry(x, p, distance, heavy) {
      const at = this.along(x), i = Math.floor(at), k = at - i;
      const a = this.nodes[i], b = this.nodes[i + 1];
      const ax = mix(a.x, b.x, k), ay = mix(a.y, b.y, k);
      const dx = p.x - ax, dy = p.y - ay;
      const d = Math.sqrt(dx * dx + dy * dy) || 1e-6;
      if (d <= distance) return;
      const off = (d - distance) / d;
      const give = heavy;
      p.x -= dx * off * (1 - give);
      p.y -= dy * off * (1 - give);
      a.x += dx * off * give * (1 - k) * a.w;
      a.y += dy * off * give * (1 - k) * a.w;
      b.x += dx * off * give * k * b.w;
      b.y += dy * off * give * k * b.w;
    }
    move(dt, lean) {
      for (let i = 0; i < this.nodes.length; i++) if (this.nodes[i].w) drift(this.nodes[i], dt, lean * GRAVITY * 0.4, GRAVITY * 0.4, 3.2);
    }
    tie() {
      const n = this.nodes;
      if (this.grip) {
        const [a, b, k] = this.near(this.grip.x0);
        const ax = mix(a.x, b.x, k), ay = mix(a.y, b.y, k);
        const ex = (this.grip.x - ax) * 0.2, ey = (this.grip.y - ay) * 0.2;
        for (const p of [a, b]) {
          p.x += ex * p.w;
          p.y += ey * p.w;
        }
      }
      for (let i = 0; i < n.length - 1; i++) hold(n[i], n[i + 1], this.link, true);
      for (let i = n.length - 2; i >= 0; i--) hold(n[i], n[i + 1], this.link, true);
    }
    speed() {
      return Math.max(...this.nodes.map((p) => Math.hypot(p.x - p.px, p.y - p.py))) * 240;
    }
  }

  // ------------------------------------------------------------- a tag on a string

  class Tag {
    constructor({ links = 0, low = 388, heavy = 0.3 } = {}) {
      this.hole = point(0, 0, 0.12);
      this.low = point(0, 200, 0.05);
      this.rope = Array.from({ length: links }, () => point(0, 0, 1));
      this.long = 40; // of the string, without the loop through the hole
      this.heavy = heavy;
      this.size = spring(1, 17, 0.86);
      this.yaw = spring(0, 13, 0.42);
      this.pitch = spring(0, 14, 0.26);
      this.along = spring(0, 17, 0.2);
      this.across = spring(0, 16, 0.24);
      this.twist = spring(0, 12, 0.2);
      this.curl = spring(0, 10, 0.34);
      this.flutter = spring(0, 9, 0.8);
      this.springs = [this.size, this.yaw, this.pitch, this.along, this.across, this.twist, this.curl, this.flutter];
      this.curlLong = 60;
      this.half = 150;
      this.lowEdge = low;
      this.phase = 0;
      this.turns = 0; // half turns: odd is the back
      this.rest = { yaw: 0, pitch: 0, along: 0.0003, across: 0.0002 };
      this.grip = null;
      this.guide = null;
      this.push = { yaw: 0, pitch: 0 };
    }
    get loop() { return 50 * this.size.v; } // from the hole to the knot
    get weight() { return 200 * this.size.v; }
    get knot() { return this.rope.length ? this.rope[this.rope.length - 1] : null; }

    put(x, y, anchor) {
      const a = anchor || [x, y - this.loop];
      this.rope.forEach((p, i) => {
        const k = this.rope.length > 1 ? i / (this.rope.length - 1) : 1;
        p.x = p.px = mix(a[0], x, k);
        p.y = p.py = mix(a[1], y - this.loop, k);
      });
      Object.assign(this.hole, { x, y, px: x, py: y });
      Object.assign(this.low, { x, y: y + this.weight, px: x, py: y + this.weight });
    }

    /** A hand takes it there, and lets go after a moment. */
    lead(x, y, { speed = 20, time = 0.3, roll = 0 } = {}) {
      this.guide = { x, y, speed, left: time, time, roll };
    }

    /** A push at a place on the sheet, in points a second. */
    hit(x, y, strength = 1) {
      const far = clamp(y / this.lowEdge, -0.1, 1);
      const dt = 1 / 240;
      const side = x / this.half;
      this.low.px += side * 210 * strength * dt * (0.3 + far);
      this.low.py += 60 * strength * dt;
      this.hole.py += 90 * strength * dt;
      this.yaw.go += side * 5.2 * strength * (this.turns % 2 ? -1 : 1);
      this.pitch.go -= (far - 0.25) * 6.5 * strength;
      this.along.go -= (far - 0.3) * 0.022 * strength;
      this.across.go += side * 0.013 * strength;
      this.twist.go += side * (far - 0.4) * 0.006 * strength;
      this.curl.go += 5 * strength * (this.turns % 2 ? -1 : 1);
    }

    roll() {
      return Math.atan2(-(this.low.x - this.hole.x), this.low.y - this.hole.y);
    }

    move(dt, lean) {
      const h = this.hole, l = this.low;
      const wasX = h.x - h.px, wasY = h.y - h.py;
      for (let i = 0; i < this.rope.length; i++) drift(this.rope[i], dt, lean * GRAVITY, GRAVITY, 5);
      // Paper is light: the faster it goes, the more the air holds it.
      const goX = l.x - l.px, goY = l.y - l.py;
      const fast = Math.sqrt(goX * goX + goY * goY) / dt;
      const air = 1.7 + Math.min(5, fast * 0.0035);
      drift(h, dt, lean * GRAVITY, GRAVITY, air);
      drift(l, dt, lean * GRAVITY, GRAVITY, air);

      if (this.guide) {
        const g = this.guide;
        const k = Math.min(1, (g.left / g.time) * 4);
        const steer = (p, x, y, w) => {
          const vx = (p.x - p.px) / dt, vy = (p.y - p.py) / dt;
          const ax = w * w * (x - p.x) - 1.9 * w * vx;
          const ay = w * w * (y - p.y) - 1.9 * w * vy - GRAVITY;
          p.x += ax * k * dt * dt;
          p.y += ay * k * dt * dt;
        };
        steer(h, g.x, g.y, g.speed);
        steer(l, g.x - Math.sin(g.roll) * this.weight, g.y + Math.cos(g.roll) * this.weight, g.speed * 0.86);
        g.left -= dt;
        if (g.left <= 0) this.guide = null;
      }

      const rest = this.turns * TURN + this.rest.yaw;
      this.yaw.to = rest + this.push.yaw;
      this.pitch.to = this.rest.pitch + this.push.pitch;
      if (this.grip) this.drag(dt);

      const jerkX = clamp((h.x - h.px - wasX) / dt, -90, 90);
      const jerkY = clamp((h.y - h.py - wasY) / dt, -90, 90);
      this.pitch.go += clamp(-jerkY * 0.0045, -0.12, 0.12);
      this.along.go += clamp(jerkY * 0.000026, -0.0008, 0.0008);
      if (!this.grip) this.yaw.go += clamp(jerkX * 0.004, -0.09, 0.09);

      const spin = ((l.x - l.px) - (h.x - h.px)) / dt / Math.max(20, this.weight);
      this.along.to = this.rest.along - clamp(this.pitch.go * 0.00026, -0.0016, 0.0016);
      this.across.to = this.rest.across - clamp(this.yaw.go * 0.00021, -0.0028, 0.0028);
      this.twist.to = clamp(spin * 0.000085, -0.0005, 0.0005);
      this.flutter.to = Math.min(8, Math.max(0, fast - 60) * 0.011);
      this.phase += dt * (3 + fast * 0.022);
      for (let i = 0; i < this.springs.length; i++) pull(this.springs[i], dt);
    }

    /** The finger has hold of one point of the sheet. */
    drag() {
      const g = this.grip;
      const s = this.size.v;
      if (g.turning) {
        // Taken by the side and pulled across: it follows the finger round, like a page.
        const k = clamp((g.x - this.hole.x) / (g.side * Math.max(60, Math.abs(g.at[0])) * s), -1, 1);
        this.yaw.to = this.turns * TURN - g.side * Math.acos(k);
        this.yaw.go += (this.yaw.to - this.yaw.v) * 6;
        this.yaw.go *= 0.93;
        return;
      }
      const share = clamp(g.at[1] / 200, -0.1, 1.5);
      const roll = this.roll();
      const lx = g.at[0] * Math.cos(this.yaw.v);
      const x = this.hole.x + (lx * Math.cos(roll) - g.at[1] * Math.sin(roll)) * s;
      const y = this.hole.y + (lx * Math.sin(roll) + g.at[1] * Math.cos(roll)) * s;
      const ex = clamp(g.x - x, -80, 80) * 0.10;
      const ey = clamp(g.y - y, -80, 80) * 0.10;
      this.hole.x += ex * (1 - share * 0.55);
      this.hole.y += ey * (1 - share * 0.55);
      this.low.x += ex * share;
      this.low.y += ey * share;
      const back = this.turns % 2 ? -1 : 1;
      this.yaw.to += clamp((g.x - g.x0) * 0.0019 - g.at[0] * 0.0012 * back, -0.6, 0.6);
      this.pitch.to += clamp((g.y - g.y0) * 0.0014, -0.35, 0.35);
      this.along.go += clamp(g.y - g.y0, -120, 120) * 0.0000055 * (g.at[1] / this.lowEdge);
    }

    /** Keeps the string whole. anchor is a place, or a line with an x on it. */
    tie(anchor) {
      const r = this.rope;
      if (r.length) {
        if (anchor.line) {
          anchor.line.carry(anchor.x, r[0], 0, this.heavy);
        } else {
          r[0].x = anchor.x;
          r[0].y = anchor.y;
        }
        const link = this.long / (r.length - 1);
        for (let i = 0; i < r.length - 1; i++) hold(r[i], r[i + 1], link, true);
        hold(r[r.length - 1], this.hole, this.loop, true);
      } else anchor.line.carry(anchor.x, this.hole, this.loop, this.heavy);
      hold(this.hole, this.low, this.weight, false);
    }

    speed() {
      const go = (p) => Math.hypot(p.x - p.px, p.y - p.py) * 240;
      return Math.max(
        go(this.hole), go(this.low),
        Math.abs(this.yaw.go) * 60, Math.abs(this.pitch.go) * 60, Math.abs(this.curl.go) * 40, Math.abs(this.size.go) * 300,
        Math.abs(this.along.go) * 40000, Math.abs(this.across.go) * 40000, Math.abs(this.twist.go) * 100000, Math.abs(this.flutter.v) * 6,
        Math.abs(this.yaw.to - this.yaw.v) * 100, Math.abs(this.size.to - this.size.v) * 300, Math.abs(this.curl.to - this.curl.v) * 40,
      );
    }

    pose() {
      return {
        x: this.hole.x, y: this.hole.y, s: this.size.v,
        yaw: this.yaw.v, pitch: clamp(this.pitch.v, -0.9, 0.9), roll: this.roll(),
        along: clamp(this.along.v, -0.0032, 0.0032), across: clamp(this.across.v, -0.005, 0.005),
        twist: clamp(this.twist.v, -0.0007, 0.0007), flutter: this.flutter.v, phase: this.phase,
        curl: this.curl.v, curlLong: this.curlLong, curlAt: [this.half, this.lowEdge],
      };
    }
  }

  // -------------------------------------- the stub: torn off, then threaded on the line by two holes

  class Strip {
    constructor() {
      this.a = point(0, 0, 0.3);
      this.b = point(0, 0, 0.3);
      this.size = spring(1, 15, 0.8);
      this.yaw = spring(0, 11, 0.5);
      this.pitch = spring(0, 11, 0.2);
      this.along = spring(0, 15, 0.2);
      this.x = spring(120, 12, 0.72); // its middle, along the line
      this.springs = [this.size, this.yaw, this.pitch, this.along, this.x];
      this.free = false;
      this.on = false;
      this.fallen = 0;
      this.push = 0;
      this.reach = 128; // from its middle to a hole
    }
    get half() { return this.reach * this.size.v; }
    drop(pose, spin) {
      const c = Math.cos(pose.roll) * this.reach * pose.s, s = Math.sin(pose.roll) * this.reach * pose.s;
      const dt = 1 / 240;
      Object.assign(this.a, { x: pose.x - c, y: pose.y - s });
      Object.assign(this.b, { x: pose.x + c, y: pose.y + s });
      Object.assign(this.a, { px: this.a.x + 20 * dt, py: this.a.y - (90 + spin * 130) * dt });
      Object.assign(this.b, { px: this.b.x - 30 * dt, py: this.b.y - (90 - spin * 130) * dt });
      this.size.v = pose.s;
      this.yaw.v = pose.yaw;
      this.free = true;
      this.on = true;
      this.fallen = 0;
    }
    move(dt, line, lean) {
      const down = GRAVITY * (this.free ? 0.75 : 1);
      drift(this.a, dt, lean * GRAVITY, down, 1.6);
      drift(this.b, dt, lean * GRAVITY, down, 1.6);
      for (let i = 0; i < this.springs.length; i++) pull(this.springs[i], dt);
      this.along.to = clamp(-this.pitch.go * 0.0009, -0.004, 0.004);
      this.pitch.to = this.push;
      if (this.free) {
        this.fallen += dt;
        const k = clamp((this.fallen - 0.10) / 0.28, 0, 1);
        const w = 26 * k;
        for (const [p, side] of [[this.a, -1], [this.b, 1]]) {
          const [x, y] = line.at(this.x.v + side * this.half);
          p.x += (w * w * (x - p.x) - 1.5 * w * ((p.x - p.px) / dt)) * dt * dt;
          p.y += (w * w * (y - p.y) - 1.5 * w * ((p.y - p.py) / dt) - GRAVITY * 0.75 * k) * dt * dt;
        }
        const [x, y] = line.at(this.x.v);
        if (this.fallen > 0.42 && Math.hypot((this.a.x + this.b.x) / 2 - x, (this.a.y + this.b.y) / 2 - y) < 14) {
          this.free = false;
          this.pitch.go += 5;
        }
      }
    }
    tie(line) {
      hold(this.a, this.b, this.half * 2, false);
      if (this.free) return;
      line.carry(this.x.v - this.half, this.a, 0, 0.32);
      line.carry(this.x.v + this.half, this.b, 0, 0.32);
    }
    hit(x, strength = 1) {
      this.pitch.go -= 7 * strength;
      this.a.py -= (90 - x * 0.5) * strength / 240;
      this.b.py -= (90 + x * 0.5) * strength / 240;
    }
    speed() {
      const go = (p) => Math.hypot(p.x - p.px, p.y - p.py) * 240;
      return Math.max(go(this.a), go(this.b), Math.abs(this.pitch.go) * 40, Math.abs(this.yaw.go) * 60, Math.abs(this.size.go) * 200, Math.abs(this.x.go), Math.abs(this.x.to - this.x.v) * 3, Math.abs(this.size.to - this.size.v) * 200, Math.abs(this.yaw.to - this.yaw.v) * 60);
    }
    pose() {
      const { a, b } = this;
      return {
        x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, s: this.size.v,
        yaw: this.yaw.v, pitch: clamp(this.pitch.v, -1.1, 1.1), roll: Math.atan2(b.y - a.y, b.x - a.x),
        along: this.along.v, across: 0, twist: 0, flutter: 0, phase: 0, curl: 0, curlLong: 20, curlAt: [150, 68],
      };
    }
  }

  window.Body = { Line, Tag, Strip, spring, pull };
})();
