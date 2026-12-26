import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { Label, Rect } from "./scoring";

type Scene = { id: string; file: string; group: string; boxes: Label[]; crop?: Rect };

const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));

// The optional second directory supplies the lead's annotations for tuning only.
// For a fresh set put the crop (fractions including the margin) directly on each row.
export function views(root: string, annotations?: string) {
  const list = json(join(root, "pictures.json"));
  const omit = new Set<string>(annotations ? json(join(annotations, "clean-but-not-clean.json")) : []);
  const crops = annotations ? json(join(annotations, "item-boxes.json")) : {};
  return expand(list, omit, crops);
}

export function expand(list: Scene[], omit = new Set<string>(), crops: Record<string, Rect> = {}) {
  return list.flatMap<Omit<Scene, "id">>(({ id, file, group, boxes, crop = crops[id] }) => {
    if (group === "clean" && omit.has(id)) return [];
    const whole = { file, group, boxes, crop: undefined };
    if (group === "face" || !crop) return [whole];
    const item = { ...whole, crop };
    return group === "clean" ? [item] : [whole, item];
  });
}
