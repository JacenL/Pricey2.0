// What is written on each piece of paper, where, and in which order the pencil writes it.
// Places are in units of the tag, with 0,0 at the hole. An upright tag is 300 wide and 388 long below the hole.
// When the phone is held sideways the tag is cut wider and shorter: 380 by 320.
(() => {
  "use strict";

  const { lettering, ring, under, trace, lengthOf, clamp } = window.Hand;
  let wide_ = false;
  let X = -124;
  let ROOM = 248;
  const pick = (list) => list[Math.floor(Math.random() * list.length)];

  /** Which of the two cuts the next pages are written for. */
  function cut(wide) {
    wide_ = wide;
    X = wide ? -164 : -124;
    ROOM = wide ? 328 : 248;
  }

  /** Collects words, lines, places to tap and the way the pencil goes. */
  function page() {
    const p = { words: [], lines: [], hits: [], path: [], say: [], end: 0 };

    p.word = (text, x, y, size, { weight = 400, at, long, tone, room = X + ROOM - x, follow = false, tag = "p" } = {}) => {
      const measure = p.measure;
      let wide = measure(text, size, weight);
      if (wide > room) {
        size *= room / wide;
        wide = room;
      }
      p.words.push({ text, x, y, size, weight, tone, t0: at, t1: at === undefined ? undefined : at + (long || 0) });
      if (follow) {
        const points = [];
        for (let i = 0; i <= 30; i++) points.push([x + (wide * i) / 30, y - size * (0.25 + 0.22 * Math.sin(i * 2.1))]);
        p.path.push({ t0: at, t1: at + long, points });
      }
      if (tag) p.say.push([tag, text]);
      p.end = Math.max(p.end, (at || 0) + (long || 0));
      return wide;
    };

    p.line = (points, w, { at, long = 0, press, tone, seed, wobble, follow = true } = {}) => {
      p.lines.push({ points, w, press, tone, seed, wobble, t0: at, t1: at === undefined ? undefined : at + long });
      if (at !== undefined && follow) p.path.push({ t0: at, t1: at + long, points });
      p.end = Math.max(p.end, (at || 0) + long);
    };

    /** A price, stroke after stroke. Returns its size. */
    p.price = (text, x, y, high, room, { at, long, seed = 1, thick = 0.15 } = {}) => {
      const l = lettering(text, x - 0.05 * high, y, high, room + 0.08 * high, seed);
      const total = l.lines.reduce((sum, line) => sum + lengthOf(line), 0);
      let done = 0;
      l.lines.forEach((points, i) => {
        const part = lengthOf(points) / total;
        // The hand needs a moment to go from one stroke to the next.
        p.line(points, 100 * l.k * thick, {
          at: at === undefined ? undefined : at + done * long, long: part * long * 0.94, press: 1.2, seed: seed + i * 3, wobble: 0.012 * high,
        });
        done += part;
      });
      return l;
    };

    /** A loose drawing. It is never spoken, and never something to tap. */
    p.doodle = (name, x, y, k, { at, long = 0, w = 2.2, press = 0.8, tone, seed = seedOf(), follow = true, flip } = {}) => {
      for (const line of window.Doodles.lines(name, { x, y, k, at, long, w, press, tone, seed, flip })) {
        p.lines.push(line);
        if (at !== undefined && follow) p.path.push({ t0: line.t0, t1: line.t1, points: line.points });
      }
      p.end = Math.max(p.end, (at || 0) + long);
    };

    p.hit = (id, label, x, y, w, h, more = {}) => p.hits.push({ id, label, x, y, w, h, ...more });
    return p;
  }

  /** Words that lead somewhere, with a line under them. */
  function lead(p, id, text, x, y, size, { at, more, label, room } = {}) {
    const wide = p.word(text, x, y, size, { weight: 600, tone: 1, at, long: 0.16, follow: at !== undefined, tag: null, room });
    p.line(under(x, y + size * 0.36, wide, y), 2.3, { at: at === undefined ? undefined : at + 0.18, long: 0.1, tone: 1, press: 0.95, seed: 31 + (y | 0) });
    p.hit(id, label || text, x - 12, y - 32, Math.max(wide + 24, 60), 50, more);
  }

  const seedOf = () => 1 + Math.floor(Math.random() * 400);

  /** Under "Details" somebody could not leave the paper alone. */
  function idle(p, x, y, look, k = 0.36) {
    p.doodle(pick(window.Doodles.idle[look] || window.Doodles.idle.snow), x, y, k, { at: p.end + 0.12, long: 0.42, w: 2, press: 0.74 });
  }

  const pages = {
    first(p) {
      if (wide_) {
        p.word("Point at a thing.", X, 97, 33, { weight: 600, tag: null });
        p.word("Tap it to see its price.", X, 135, 33, { weight: 600, tag: null });
        p.say.push(["h1", "Point at a thing. Tap it to see its price."]);
        const lines = ["When your phone isn’t sure what you", "tapped, a picture of it, with anything", "on its screen, may be sent to Claude."];
        lines.forEach((text, i) => p.word(text, X, 177 + i * 27, 19.5, { tag: null }));
        p.say.push(["p", lines.join(" ")]);
        p.word("For passengers, not for drivers.", X, 268, 19.5, { weight: 600 });
        p.doodle("road", 0, 283, 1.3, { w: 2 });
        p.rider = { lines: window.Doodles.lines("car", { x: 0, y: 301, k: 0.40, w: 2.1, seed: 5 }), y: 301, from: -118, to: 128, x: -96 };
        p.face = { x: 0, y: 39, k: 0.95 };
        return;
      }
      p.word("Point at a thing.", X, 101, 27, { weight: 600, tag: null });
      p.word("Tap it to see its price.", X, 135, 27, { weight: 600, tag: null, room: ROOM });
      p.say.push(["h1", "Point at a thing. Tap it to see its price."]);
      const lines = ["When your phone isn’t sure what", "you tapped, a picture of it, with", "anything on its screen, may be", "sent to Claude."];
      lines.forEach((text, i) => p.word(text, X, 188 + i * 25.5, 17.2, { tag: null }));
      p.say.push(["p", lines.join(" ")]);
      p.word("For passengers, not for drivers.", X, 316, 17.2, { weight: 600 });
      p.doodle("road", 0, 343, 1, { w: 2 });
      p.rider = { lines: window.Doodles.lines("car", { x: 0, y: 352, k: 0.44, w: 2, seed: 5 }), y: 352, from: -84, to: 86, x: -62 };
      p.face = { x: 0, y: 48, k: 1.12 };
    },

    look(p) {
      p.face = { x: 0, y: wide_ ? 156 : 178, k: 3.5 };
    },

    closer(p) {
      p.word("Taking a", X, 128, 38, { weight: 600, at: 0.10, long: 0.22, follow: true, tag: null });
      p.word("closer look", X, 176, 38, { weight: 600, at: 0.36, long: 0.30, follow: true, tag: null });
      p.say.push(["p", "Taking a closer look"]);
      // While it takes a while, the pencil draws something.
      p.doodle(pick(["sneaker", "mug", "car", "headphones", "plant"]), wide_ ? 6 : 0, wide_ ? 252 : 284, wide_ ? 1.02 : 1.3, { at: 0.74, long: 1.12, w: 2.7 });
      p.face = { x: 0, y: 46, k: 1.25 };
    },

    /** The price. `thing` has a name, a price and a note. */
    price(p, thing, { fast = true, corrected = false, chosen = -1, look } = {}) {
      const seed = seedOf();
      const at = fast ? 0.07 : 0.22;
      const [low, high] = thing.price.split(" to ");
      p.face = { x: 0, y: high ? 41 : 46, k: 1.05 };
      if (high) {
        p.word(thing.name, X, 92, 20, { weight: 600, tag: "h2", at: fast ? 0.08 : 0.2, long: 0.1 });
        const long = fast ? 0.35 : 0.5;
        const a = p.price(low, X, 106, 74, wide_ ? 184 : 200, { at, long: long * 0.5, seed });
        p.price(high, X, 190, 74, wide_ ? 184 : 200, { at: at + long * 0.54, long: long * 0.46, seed: seed + 20 });
        p.word("to", X + a.wide + (wide_ ? 6 : 10), 172, wide_ ? 26 : 29, { weight: 600, at: at + long * 0.5, long: 0.02, tag: null });
        p.say.push(["p", thing.price]);
        const then = at + long + 0.12;
        p.word(thing.note, X, wide_ ? 292 : 289, 17, { at: then, long: 0.22, follow: true });
        if (thing.versions) {
          // Upright they stand in a row under the price, and sideways in a column beside it.
          const wide = wide_ ? 92 : 252 / thing.versions.length;
          thing.versions.forEach((version, i) => {
            const x = wide_ ? X + ROOM - 40 : X - 2 + wide * (i + 0.5);
            const y = wide_ ? 114 + i * 53 : 323;
            const when = then + 0.26 + i * 0.17;
            const w = p.measure(version.label, 16, 600);
            p.word(version.label, x - w / 2, y + 6, 16, { weight: 600, at: chosen < 0 ? when : undefined, long: 0.05, tag: null, tone: 1 });
            p.line(ring(x, y, wide - 9, 38, seed + i), 2.2, { at: chosen < 0 ? when + 0.05 : undefined, long: 0.1, tone: 1, press: 0.92, seed: seed + i, wobble: 0.4 });
            if (i === chosen) p.line(ring(x, y, wide - 5, 42, seed + i + 9), 4.6, { at: 0, long: 0.16, tone: 1, press: 1.05, seed: seed + i + 60, wobble: 0.6 });
            p.hit(`version:${i}`, version.label, x - wide / 2, y - 26, wide, 52, { pressed: i === chosen });
          });
        }
      } else {
        const top = wide_ ? 112 : 122;
        p.word(thing.name, X, wide_ ? 96 : 104, 21, { weight: 600, tag: "h2", at: fast ? 0.08 : 0.2, long: 0.1 });
        const long = 0.33;
        const l = p.price(low, X, top, wide_ ? 108 : 118, ROOM, { at, long, seed });
        p.say.push(["p", thing.price]);
        const y = top + l.high + (wide_ ? 12 : 15);
        const w = Math.min(ROOM, l.wide);
        p.line(trace(`M${X - 2} ${y + 3} C${X + w * 0.3} ${y - 3} ${X + w * 0.7} ${y - 2} ${X + w + 2} ${y - 1}`), 4.6, {
          at: at + long + 0.10, long: 0.17, press: 1.0, seed: seed + 60, wobble: 1.1,
        });
        p.word(thing.note, X, y + (wide_ ? 28 : 38), 17, { at: at + long + 0.36, long: 0.34, follow: true });
      }
      const y = wide_ ? (high ? 292 : 302) : high ? 372 : 350;
      if (wide_ && high) lead(p, "details", "Details", X + ROOM - 66, y, 17, { at: p.end + 0.06 });
      else if (corrected) p.word("Thanks. We’ll check it.", X, y, 17, { weight: 600, at: p.end + 0.08, long: 0.3, follow: true });
      else {
        lead(p, "details", "Details", X, y, 17, { at: p.end + 0.06 });
        idle(p, wide_ ? X + 210 : 14, high ? y - 9 : y - 5, look, high ? 0.27 : 0.36);
      }
    },

    details(p, thing) {
      p.word(thing.name, X, wide_ ? 48 : 58, 21, { weight: 600, tag: "h2" });
      let y = wide_ ? 62 : 76;
      for (const row of thing.details) {
        const l = p.price(row.price, X, y, wide_ ? 48 : 50, 192, { seed: seedOf(), thick: 0.15 });
        const right = y + l.high;
        p.word(row.kind, X + l.wide + 10, right - 3, 20, { tag: null });
        p.say.push(["p", `${row.price} ${row.kind}`]);
        lead(p, `link:${row.from}`, `From ${row.from}`, X, right + (wide_ ? 25 : 28), 16, { more: { href: row.link } });
        p.word(`Checked ${row.date}`, X, right + (wide_ ? 48 : 55), 16);
        p.say.push(["p", `From ${row.from}`]);
        y = right + (wide_ ? 68 : 82);
      }
      const x = wide_ ? X + ROOM - 54 : X + 52;
      const low = wide_ ? 284 : 343;
      p.line(ring(x, low, 116, 44, seedOf()), 2.4, { tone: 1, press: 0.92, seed: 12, wobble: 0.5 });
      p.word("Not right?", x - p.measure("Not right?", 17, 600) / 2, low + 6, 17, { weight: 600, tone: 1, tag: null });
      p.hit("fix", "Not right?", x - 60, low - 26, 122, 52);
    },

    fix(p, thing) {
      p.word("Which one is it?", X, wide_ ? 50 : 58, 25, { weight: 600, at: 0.12, long: 0.2, follow: true, tag: "h2" });
      [...thing.others.map((o) => o.name), "None of these"].forEach((name, i) => {
        const y = wide_ ? 106 + i * 57 : 118 + i * 66;
        const at = 0.36 + i * 0.13;
        const wide = p.word(name, X, y, 19, { weight: 600, tone: 1, at, long: 0.1, follow: true, tag: null });
        p.line(under(X, y + 9, wide, i), 2.3, { at: at + 0.1, long: 0.03, tone: 1, press: 0.95, seed: 40 + i });
        p.hit(i < thing.others.length ? `other:${i}` : "none", name, X - 14, y - 34, ROOM + 24, 56);
      });
      if (wide_) p.doodle("spiral", 128, 268, 0.5, { at: p.end + 0.1, long: 0.4, w: 2, press: 0.74 });
    },

    thanks(p) {
      p.word("Thank you.", X, 128, 38, { weight: 600, at: 0.14, long: 0.24, follow: true });
      ["Someone will check this one.", "Until then, it stays as it is", "for everybody else."].forEach((text, i) => {
        p.word(text, X, 176 + i * 25, 17, { at: 0.46 + i * 0.16, long: 0.14, follow: true, tag: null });
      });
      p.say.push(["p", "Someone will check this one. Until then, it stays as it is for everybody else."]);
      p.doodle("plane", wide_ ? 20 : 14, wide_ ? 276 : 312, wide_ ? 0.95 : 1.25, { at: 1.05, long: 0.8, w: 2.5 });
      p.face = { x: 0, y: 46, k: 1.25 };
    },

    // ---- the stub, with 0,0 between its two holes
    stub(p) {
      const wide = p.measure("Turn on the camera", 24, 600);
      p.word("Turn on the camera", -wide / 2, 38, 24, { weight: 600, tag: null });
    },
    strip(p, text, { size = 22.5, act } = {}) {
      const wide = Math.min(262, p.measure(text, size, 600));
      p.word(text, -wide / 2, 40, size, { weight: 600, room: 262, at: 0.24, long: 0.22, tag: act ? null : "p", tone: act ? 1 : 0 });
      if (act) p.line(under(-wide / 2, 49, wide, 4), 3.2, { at: 0.46, long: 0.1, tone: 1, press: 0.95, seed: 9, follow: false });
    },

    /** A small tag on the line, in its own colours. */
    mini(p, name) {
      const wide = p.measure(name, 92, 600);
      p.word(name, -Math.min(wide, 268) / 2, 330, 92, { weight: 600, room: 268 });
      p.face = { x: 0, y: 140, k: 3.4 };
    },
    /** What is on it while it is not the one in use. */
    badge(p, name) {
      p.doodle(name, 0, 150, 1.75, { w: 9, press: 1, seed: 3 });
    },
  };

  /** Writes a page. The painter turns it into something it can draw. */
  function write(painter, density, name, ...rest) {
    const p = page();
    p.measure = painter.measure;
    pages[name](p, ...rest);
    p.path.sort((a, b) => a.t0 - b.t0);
    return {
      name, face: p.face, hits: p.hits, path: p.path, say: p.say, end: p.end,
      words: painter.words(p.words, density),
      lines: p.lines.length ? painter.lines(p.lines) : null,
      rider: p.rider && { ...p.rider, mesh: painter.lines(p.rider.lines) },
    };
  }

  /** The face: two eyes and a short mouth. x and y say where it looks, each from -1 to 1. */
  function face({ x, y, k }, { lookX, lookY, open, wide, smile, round }) {
    const at = (px, py) => [x + (px + lookX * 5) * k, y + (py + lookY * 4) * k];
    const lines = [];
    const tall = 5.2 * (1 + wide * 0.35) * clamp(open, 0, 1);
    for (const side of [-1, 1]) {
      const ex = side * 17;
      if (tall < 1.4) lines.push({ points: [at(ex - 5, 1.2), at(ex, 2), at(ex + 5, 1.2)], w: 3.4 * k, press: 1.2, seed: 3 + side, wobble: 0 });
      else lines.push({ points: [at(ex + 0.4, -tall), at(ex - 0.2, tall)], w: 8.6 * k * (1 + wide * 0.22), press: 1.35, seed: 5 + side, wobble: 0 });
    }
    const mx = lookX * 1.5, my = 13 + lookY * 1.2;
    if (round > 0.45) {
      const o = [];
      for (let i = 0; i <= 16; i++) o.push(at(mx + Math.cos(1 + i * 0.41) * 3.2 * round, my + 2.5 + Math.sin(1 + i * 0.41) * 3.8 * round));
      lines.push({ points: o, w: 3 * k, press: 1.15, seed: 8, wobble: 0 });
    } else {
      const m = [];
      const half = 6.5 + smile * 2.5;
      for (let i = -5; i <= 5; i++) m.push(at(mx + (i / 5) * half, my + (1 - (i / 5) ** 2) * (2.2 + smile * 4.2) - smile * 1.2));
      lines.push({ points: m, w: 3.1 * k, press: 1.15, seed: 8, wobble: 0 });
    }
    return lines;
  }

  window.Writing = { write, face, cut };
})();
