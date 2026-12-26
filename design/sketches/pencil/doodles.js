// The loose drawings: what a relaxed person leaves on a wall and in the empty corners of a tag.
// Nothing here says anything or can be pressed. A drawing is about 100 wide, with 0,0 in its middle.
(() => {
  "use strict";

  const { trace, hash } = window.Hand;

  const circle = (x, y, r, from = -2.2, turns = 1.08, flat = 1) => {
    const p = [];
    const n = Math.max(14, Math.round(r * 1.6));
    for (let i = 0; i <= n; i++) {
      const a = from + (i / n) * Math.PI * 2 * turns;
      const grow = 0.96 + 0.07 * (i / n); // It does not quite meet itself.
      p.push([x + Math.cos(a) * r * grow, y + Math.sin(a) * r * grow * flat]);
    }
    return p;
  };

  /** Hatching: loose parallel strokes inside a shape. Some stop early and some run over its edge. */
  function hatch(outline, angle, gap, seed = 1) {
    const c = Math.cos(angle), s = Math.sin(angle);
    const p = outline.map(([x, y]) => [x * c + y * s, -x * s + y * c]);
    const ys = p.map((q) => q[1]);
    const out = [];
    let row = 0;
    for (let y = Math.min(...ys) + gap * 0.6; y < Math.max(...ys); y += gap * (1 + 0.22 * hash(row, seed)), row++) {
      const cuts = [];
      for (let i = 0; i < p.length; i++) {
        const [ax, ay] = p[i], [bx, by] = p[(i + 1) % p.length];
        if (ay > y !== by > y) cuts.push(ax + ((bx - ax) * (y - ay)) / (by - ay));
      }
      cuts.sort((a, b) => a - b);
      for (let i = 0; i + 1 < cuts.length; i += 2) {
        const a = cuts[i] + 0.8 + hash(row, seed + 3) * 1.4, b = cuts[i + 1] - 0.4 + hash(row, seed + 5) * 1.8;
        if (b - a < 2) continue;
        const slip = hash(row, seed + 7) * 0.9;
        out.push([[a * c - y * s, a * s + y * c], [b * c - (y + slip) * s, b * s + (y + slip) * c]]);
      }
    }
    return out;
  }

  /** A leaf from its stalk to its tip, with a vein. */
  const leaf = (x0, y0, x1, y1, fat) => {
    const dx = x1 - x0, dy = y1 - y0;
    const at = (k, side) => `${x0 + dx * k - dy * side} ${y0 + dy * k + dx * side}`;
    return [
      trace(`M${x0} ${y0} C${at(0.25, fat)} ${at(0.7, fat * 0.9)} ${x1} ${y1}`),
      trace(`M${x1} ${y1} C${at(0.75, -fat * 0.8)} ${at(0.3, -fat)} ${x0} ${y0}`),
      trace(`M${x0} ${y0} C${at(0.3, 0.03)} ${at(0.6, 0.03)} ${at(0.82, 0)}`),
    ];
  };

  /** A star in one go, without lifting the pencil. */
  const star = (x, y, r, turn = 0) => {
    const p = [];
    for (let i = 0; i <= 5; i++) {
      const a = -Math.PI / 2 + turn + i * Math.PI * 0.8;
      const long = r * (i === 5 ? 1.16 : i % 2 ? 0.96 : 1.04);
      p.push([x + Math.cos(a) * long, y + Math.sin(a) * long]);
    }
    return p;
  };
  const flake = (x, y, r, turn = 0) => {
    const out = [];
    for (let i = 0; i < 3; i++) {
      const a = turn + (i * Math.PI) / 3;
      const c = Math.cos(a), s = Math.sin(a);
      out.push([[x - c * r, y - s * r], [x + c * r * 1.06, y + s * r * 1.06]]);
      for (const end of [-1, 1]) {
        const at = (k, side) => [x + end * (c * r * k - s * r * side), y + end * (s * r * k + c * r * side)];
        out.push([at(0.92, 0.24), at(0.62, 0), at(0.92, -0.24)]);
      }
    }
    return out;
  };
  const spiral = (x, y, r, turns = 3) => {
    const p = [];
    const n = turns * 18;
    for (let i = 0; i <= n; i++) {
      const a = 0.6 + (i / n) * turns * Math.PI * 2;
      p.push([x + Math.cos(a) * r * (0.1 + 0.9 * (i / n)), y + Math.sin(a) * r * (0.1 + 0.9 * (i / n)) * 0.92]);
    }
    return p;
  };
  const dash = (points, on = 5, off = 5) => {
    const p = window.Hand.even(points, 1);
    const out = [];
    for (let i = 0; i + 2 < p.length; i += on + off) out.push(p.slice(i, i + on + 1));
    return out;
  };

  // firm: the lines that make the drawing. soft: small lines. shade: hatching, lighter than all of it.
  const T = (...d) => d.map(trace);
  const DRAWINGS = {
    sneaker: () => ({
      firm: T(
        "M-49 13 C-52 0 -47 -12 -47 -28",
        "M-47 -27 C-39 -20 -28 -20 -18 -28",
        "M-19 -27 C-9 -14 4 -7 19 -5 C35 -3 49 2 51 14",
        "M-52 13 C-30 17 20 17 53 12",
        "M-50 14 C-54 20 -51 28 -44 28 C-20 31 24 31 43 28 C53 27 56 19 51 13",
      ),
      soft: T(
        "M-18 -28 C-17 -35 -10 -36 -6 -30 C-4 -26 0 -21 4 -17",
        "M30 15 C27 7 30 1 36 -1",
        "M-49 -5 C-40 -4 -34 3 -33 14",
        "M-13 -11 L-3 -22", "M-4 -5 L5 -16", "M6 0 L14 -10",
        "M-7 -21 C-22 -34 -14 -46 -5 -23", "M-5 -23 C4 -44 16 -36 -4 -21", "M-4 -21 C2 -14 -4 -8 1 -2",
        "M-22 13 L-13 -4", "M-13 14 L-3 1",
      ),
      shade: [
        ...hatch([[-49, 16], [50, 15], [51, 22], [44, 27], [-45, 27]], -1.05, 4.6, 3),
        ...hatch([[-48, -3], [-38, -1], [-34, 12], [-48, 12]], 0.7, 3.4, 5),
      ],
    }),
    mug: () => ({
      firm: [
        circle(-3, -20, 24, -2.6, 1.07, 0.27),
        ...T("M-27 -20 C-27 0 -25 18 -21 27", "M21 -20 C21 0 19 18 15 27", "M-22 26 C-14 32 8 32 16 26", "M21 -12 C41 -19 43 13 18 14"),
      ],
      soft: T(
        "M20 -5 C32 -9 33 7 18 7",
        "M-21 -18 C-12 -14 6 -14 15 -18",
        "M-26 -2 C-14 4 8 4 20 -2", "M-25 4 C-14 10 8 10 19 4",
        "M-13 -34 C-21 -42 -5 -47 -13 -57", "M2 -33 C-6 -43 10 -49 2 -61", "M14 -35 C8 -41 18 -46 13 -53",
      ),
      shade: hatch([[8, 10], [18, 8], [15, 25], [2, 28]], -0.95, 3.8, 8),
    }),
    key: () => ({
      firm: [
        circle(-28, 0, 17, -2.2, 1.06), circle(-28, 0, 9, -1, 1.05),
        ...T("M-12 -4 L43 -4", "M-12 3 L26 3", "M43 -5 C48 -4 48 3 43 4", "M26 2 L26 17 L32 17 L32 10 L37 10 L37 17 L44 17 L43 2"),
      ],
      soft: T("M-7 -8 L-7 8", "M-3 -7 L-3 7", "M-34 -6 C-50 -34 -66 -4 -45 12 C-38 18 -30 14 -31 6", "M-46 12 C-52 18 -50 26 -56 30", "M-43 14 C-46 22 -42 26 -46 33"),
      shade: hatch([[-10, -1], [42, -1], [42, 2], [-10, 2]], -0.9, 5, 4),
    }),
    car: () => ({
      firm: [
        ...T(
          "M-46 13 C-51 2 -47 -7 -34 -9 C-28 -20 -20 -27 -5 -27 C10 -28 19 -21 26 -10 C41 -9 51 -3 49 13",
          "M-49 13 L-41 14", "M-18 14 L17 14", "M41 14 L52 13",
        ),
        circle(-30, 14, 10.5), circle(29, 14, 10.5, -1.4),
      ],
      soft: [
        ...T(
          "M-26 -9 C-22 -18 -17 -21 -7 -22 L-6 -9 L-27 -9", "M0 -9 L-1 -22 C9 -22 14 -18 19 -9 L-1 -9",
          "M-3 -9 C-2 0 -3 8 -4 13", "M3 -3 L10 -3",
          "M46 -4 C41 -4 41 3 48 3",
          "M-17 -27 L-18 -37 L6 -38 L6 -28", "M-10 -38 C-10 -43 -2 -43 -2 -38", "M-20 -28 L10 -29",
        ),
        circle(-30, 14, 3.4), circle(29, 14, 3.4),
      ],
      shade: [
        ...hatch([[-46, 2], [-6, 2], [-6, 12], [-18, 12], [-21, 5], [-38, 4], [-42, 12], [-47, 11]], -1, 4.4, 2),
        ...hatch([[-22, -18], [-9, -21], [-9, -11], [-24, -11]], -0.9, 4.4, 6),
      ],
    }),
    headphones: () => ({
      firm: T(
        "M-33 4 C-40 -46 40 -46 33 4",
        "M-31 0 C-45 2 -45 28 -30 29 C-22 28 -22 1 -31 0", "M31 0 C45 2 45 28 30 29 C22 28 22 1 31 0",
      ),
      soft: T(
        "M-27 1 C-32 -36 32 -36 27 1",
        "M-24 5 C-20 5 -20 24 -24 24", "M24 5 C20 5 20 24 24 24",
        "M-32 29 C-34 47 -8 27 -3 39 C1 48 14 36 21 42 C27 47 34 40 39 45",
        "M-13 -31 L-11 -26", "M-6 -33 L-5 -28", "M1 -33 L1 -28", "M8 -32 L7 -27",
      ),
      shade: [...hatch([[-40, 8], [-31, 2], [-26, 14], [-31, 27], [-39, 22]], -0.9, 3.6, 3), ...hatch([[29, 3], [36, 4], [40, 16], [34, 26], [29, 26]], -0.9, 3.6, 9)],
    }),
    plant: () => ({
      firm: [
        ...T("M-20 7 L-15 33", "M20 7 L15 34", "M-16 33 C-8 35 8 35 16 33", "M-24 0 C-8 3 8 3 24 -1", "M-24 -1 L-22 8 C-8 10 8 10 22 7 L24 -2"),
        ...leaf(0, 0, 2, -50, 0.3), ...leaf(-2, 0, -32, -34, 0.27), ...leaf(3, 0, 34, -32, 0.27),
      ],
      soft: [...leaf(-3, 0, -36, -9, 0.22), ...leaf(4, 0, 37, -10, 0.22), ...T("M-13 17 C-5 21 5 21 13 16")],
      shade: hatch([[4, 11], [18, 10], [15, 31], [0, 33]], -1, 3.8, 5),
    }),
    // What somebody drew while waiting, and what did not work out.
    game: () => ({
      firm: T("M-14 -46 C-15 -16 -13 16 -15 48", "M17 -48 C15 -14 18 16 16 45", "M-47 -15 C-16 -17 16 -14 48 -17", "M-45 16 C-16 14 16 17 47 14"),
      soft: [
        ...T("M-39 -39 L-22 -22", "M-22 -40 L-40 -21", "M-7 -8 L9 8", "M9 -8 L-8 9", "M25 24 L41 41", "M41 23 L24 41"),
        circle(33, -31, 9), circle(-31, 31, 9.5, -1), circle(1, -32, 8.5, 0.4),
      ],
      shade: T("M-50 -50 C-20 -18 20 22 53 52"),
    }),
    try: () => ({
      firm: T("M-30 -20 C-20 -30 14 -26 24 -15", "M-30 -20 C-18 -8 10 -6 24 -15", "M-30 -19 C-22 0 -26 14 -12 28", "M24 -15 C19 4 22 14 10 27", "M-12 28 C-4 30 4 30 10 27", "M23 -6 C46 -6 30 20 17 12"),
      soft: T("M-42 -34 C-14 -10 14 12 42 37", "M-38 32 C-12 14 16 -12 38 -36", "M-41 -30 C-12 -6 12 12 38 39"),
      shade: [],
    }),
    plane: () => ({
      firm: T("M48 -30 L-8 -14 L10 -2 L48 -30", "M10 -2 L18 20 L48 -30", "M10 -2 L9 15 L15 9"),
      soft: dash(trace("M0 14 C-14 28 -34 30 -38 16 C-41 4 -26 0 -24 12 C-22 26 -44 34 -62 30")),
      shade: hatch([[12, -1], [44, -26], [19, 15]], -0.2, 3.8, 2),
    }),
    road: () => ({
      firm: T("M-124 22 C-70 19 -10 24 40 21 C74 19 100 22 126 20"),
      soft: T("M-122 27 C-96 25 -86 28 -72 26", "M58 26 C74 24 90 27 104 25", "M-112 21 C-113 16 -110 13 -111 9", "M-108 21 C-107 17 -104 15 -103 12", "M108 20 C107 15 110 12 109 8", "M112 20 C113 16 116 15 117 12"),
      shade: [],
    }),
    // Small ones for the gaps.
    star: () => ({ firm: [star(0, 0, 40, 0.12)], soft: [], shade: [] }),
    stars: () => ({ firm: [star(-14, 6, 30, 0.1)], soft: [star(34, -22, 15, -0.3), star(30, 28, 11, 0.5)], shade: [] }),
    moon: () => ({
      firm: T("M12 -42 C-36 -44 -48 28 -2 40 C14 44 28 38 36 26 C6 30 -14 -14 14 -43"),
      soft: [star(34, -16, 11, 0.2)],
      shade: hatch([[-26, -18], [-16, -24], [-10, 10], [8, 28], [-4, 34], [-24, 18]], -0.8, 7, 4),
    }),
    dipper: () => {
      const at = [[-50, -16], [-28, -22], [-10, -8], [10, -2], [16, 22], [46, 24], [50, -4]];
      return {
        firm: at.map(([x, y], i) => star(x, y, i % 3 ? 6 : 8, i)),
        soft: [],
        shade: [...at.slice(1).map((b, i) => [at[i], b]), [at[6], at[3]]].map(([a, b]) => {
          const d = Math.hypot(b[0] - a[0], b[1] - a[1]), k = 8 / d;
          return [[a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k], [b[0] - (b[0] - a[0]) * k, b[1] - (b[1] - a[1]) * k]];
        }),
      };
    },
    flake: () => ({ firm: flake(0, 0, 40, 0.2), soft: [], shade: [] }),
    flakes: () => ({ firm: flake(-14, 4, 28, 0.1), soft: [...flake(32, -24, 13, 0.4), circle(26, 24, 4), circle(-42, -28, 3)], shade: [] }),
    cloud: () => ({
      firm: T("M-40 18 C-58 12 -48 -10 -30 -6 C-28 -28 4 -32 10 -12 C26 -22 44 -6 34 6 C46 8 44 20 34 19 C10 21 -16 20 -43 18"),
      soft: T("M-14 -4 C-10 -12 0 -12 3 -5"),
      shade: hatch([[-38, 8], [30, 8], [34, 16], [-38, 16]], -0.9, 8, 2),
    }),
    sprig: () => ({
      firm: [trace("M-44 26 C-20 18 10 4 42 -26"), ...leaf(-22, 17, -28, -8, 0.3).slice(0, 2), ...leaf(-4, 8, 8, 30, 0.3).slice(0, 2), ...leaf(8, 1, 4, -24, 0.3).slice(0, 2), ...leaf(22, -9, 40, 6, 0.3).slice(0, 2)],
      soft: [], shade: [],
    }),
    postmark: () => ({
      firm: [circle(-24, 0, 25), circle(-24, 0, 18, -0.6)],
      soft: [...T("M4 -15 C12 -21 20 -9 28 -15 C36 -21 44 -9 52 -15", "M6 -5 C14 -11 22 1 30 -5 C38 -11 46 1 54 -5", "M6 5 C14 -1 22 11 30 5 C38 -1 46 11 54 5", "M4 15 C12 9 20 21 28 15 C36 9 44 21 52 15"), star(-24, 0, 9)],
      shade: [],
    }),
    parcel: () => ({
      firm: T("M-36 -16 L-34 30 L35 31 L36 -17 L-36 -16", "M0 -16 L0 31", "M-36 5 L36 5"),
      soft: T("M0 -17 C-22 -40 -28 -16 0 -17", "M0 -17 C22 -42 30 -18 0 -17", "M0 -17 C-6 -8 -10 -8 -14 -4", "M0 -17 C5 -9 9 -9 14 -3"),
      shade: hatch([[4, 9], [33, 9], [32, 28], [4, 28]], -0.8, 7, 2),
    }),
    spiral: () => ({ firm: [spiral(0, 0, 38)], soft: [], shade: [] }),
    cube: () => ({
      firm: T("M-34 -12 L-35 34 L12 36 L14 -11 L-34 -12", "M-34 -12 L-12 -36 L37 -35 L13 -11", "M37 -36 L35 12 L12 36"),
      soft: [],
      shade: hatch([[16, -9], [35, -30], [33, 10], [14, 32]], -1, 6, 3),
    }),
    flower: () => ({
      firm: [circle(0, -14, 7), ...[0, 1, 2, 3, 4].map((i) => {
        const a = i * 1.257 - 1.57, c = Math.cos(a), s = Math.sin(a);
        const at = (r, side) => `${c * r - s * side} ${s * r + c * side - 14}`;
        return trace(`M${at(8, -3)} C${at(20, -14)} ${at(32, -4)} ${at(28, 1)} C${at(27, 10)} ${at(14, 9)} ${at(8, 4)}`);
      }), trace("M1 13 C4 26 0 34 2 46")],
      soft: leaf(2, 36, 22, 24, 0.3).slice(0, 2), shade: [],
    }),
    bolt: () => ({ firm: T("M-30 10 C-22 -14 -14 -14 -10 6 C-6 22 2 22 6 2 C10 -16 18 -16 22 0 C25 12 32 12 38 0"), soft: [], shade: [] }),
  };

  /**
   * The lines of a drawing. k is its size, and w how thick the pencil is on the screen.
   * With `at` it is written from there on, one line after another, in `long` seconds.
   */
  function lines(name, { x = 0, y = 0, k = 1, w = 2.4, at, long = 0, press = 0.86, seed = 1, tone = 0, turn = 0, flip = false } = {}) {
    const d = DRAWINGS[name]();
    const c = Math.cos(turn), s = Math.sin(turn);
    const place = ([px, py]) => {
      const qx = (flip ? -px : px) * k, qy = py * k;
      return [x + qx * c - qy * s, y + qx * s + qy * c];
    };
    const all = [
      ...d.firm.map((points) => ({ points, w, press })),
      ...d.soft.map((points) => ({ points, w: w * 0.8, press: press * 0.95 })),
      ...d.shade.map((points) => ({ points, w: w * 0.62, press: press * 0.80 })),
    ].map((line, i) => ({ ...line, points: line.points.map(place), seed: seed * 7 + i, wobble: Math.min(1.1, 1.3 * k), calm: 0.8, tone }));
    if (at === undefined) return all;
    const total = all.reduce((sum, line) => sum + window.Hand.lengthOf(line.points) + 12 * k, 0);
    let done = 0;
    for (const line of all) {
      const part = window.Hand.lengthOf(line.points);
      line.t0 = at + (done / total) * long;
      line.t1 = at + ((done + part) / total) * long;
      done += part + 12 * k;
    }
    return all;
  }

  window.Doodles = {
    lines,
    things: ["sneaker", "mug", "key", "car", "headphones", "plant"],
    // Each paper has its own small ones for the wall.
    small: { snow: ["flakes", "flake", "cloud", "star"], coal: ["stars", "moon", "dipper", "star"], kraft: ["sprig", "postmark", "flower", "spiral"] },
    badge: { snow: "flakes", coal: "moon", kraft: "parcel" },
    idle: { snow: ["flake", "spiral", "cube"], coal: ["stars", "spiral", "cube"], kraft: ["flower", "spiral", "cube"] },
    names: Object.keys(DRAWINGS),
  };
})();
