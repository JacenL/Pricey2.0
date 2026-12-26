/** Made-up items for the camera tests. The stand-in database (database.ts) adds them when it starts. */
type Price = { condition: "new" | "used"; dollars: [low: number, high: number]; daysOld: number; source: string; credit?: string };
type Item = { side: number; category: string; maker: string; model: string; twin?: boolean; versions: { details: Record<string, string>; prices: Price[] }[] };

/** Each item has its own direction, so that made-up numbers fit one item and no other. */
export const items: Item[] = [
  {
    side: 1, category: "headphones", maker: "Acme", model: "Quiet 5",
    versions: [{ details: {}, prices: [
      { condition: "new", dollars: [399, 399], daysOld: 2, source: "Example Shop" },
      { condition: "used", dollars: [180, 240], daysOld: 5, source: "Example Market", credit: "Data by Example Market" },
    ] }],
  },
  {
    side: 2, category: "phone", maker: "Acme", model: "Slab 12",
    versions: [
      { details: { storage: "128 GB" }, prices: [{ condition: "new", dollars: [699, 699], daysOld: 1, source: "Example Shop" }] },
      { details: { storage: "256 GB" }, prices: [{ condition: "new", dollars: [1099, 1099], daysOld: 1, source: "Example Shop" }] },
      { details: { storage: "512 GB" }, prices: [] },
    ],
  },
  { side: 3, category: "keyboard", maker: "Acme", model: "Clack 60", twin: true, versions: [{ details: {}, prices: [{ condition: "used", dollars: [40, 60], daysOld: 3, source: "Example Market" }] }] },
  { side: 4, category: "keyboard", maker: "Acme", model: "Clack 61", twin: true, versions: [{ details: {}, prices: [{ condition: "new", dollars: [89, 89], daysOld: 3, source: "Example Shop" }] }] },
  { side: 5, category: "camera", maker: "Acme", model: "Lens 3", versions: [{ details: {}, prices: [{ condition: "new", dollars: [550, 550], daysOld: 60, source: "Example Shop" }] }] },
  { side: 6, category: "watch", maker: "Acme", model: "Tick 200", versions: [{ details: {}, prices: [{ condition: "used", dollars: [70, 95], daysOld: 200, source: "Example Market" }] }] },
];

/** What the made-up models answer for a tap. With several directions it fits several items half. */
export const numbersFor = (...sides: number[]): number[] => Array.from({ length: 512 }, (_, i) => (sides.includes(i) ? 7 : 0));
