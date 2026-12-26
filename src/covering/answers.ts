// Coordinates are fractions of the rotated picture, before undoing the turn.
export type Box = { left: number; top: number; right: number; bottom: number };
type Answers = Record<string, { dims: readonly number[]; data: unknown }>;

function check(ok: boolean) {
  if (!ok) throw new Error("Invalid covering result");
}

// Check even the rows below the cutoff. A broken score must never look like a clean photo.
function read(answer: Answers, name: string, rows: number, width: number, min: number, max: number) {
  const tensor = answer[name];
  if (!tensor || !(tensor.data instanceof Float32Array)) throw new Error("Missing covering result");
  const { dims, data } = tensor;
  check(dims.length === 3 && dims[0] === 1 && dims[1] === rows && dims[2] === width && data.length === rows * width);
  for (let i = 0; i < data.length; i++) check(data[i]! >= min && data[i]! <= max);
  return data;
}

/** Whether a box has a real area on the picture. */
const possible = ({ left, top, right, bottom }: Box) =>
  [left, top, right, bottom].every(Number.isFinite) && left < right && top < bottom && left < 1 && top < 1 && right > 0 && bottom > 0;
function validate(box: Box) {
  check(possible(box));
  return box;
}

export function plates(answer: Answers, zoomed = false) {
  const scores = read(answer, "scores", 300, 1, 0, 1);
  // D-FINE's raw proposals can extend outside the image and even have negative
  // widths at low scores. Such a weak one shows nothing. A sure one must have a real area on the crop.
  const boxes = read(answer, "boxes", 300, 4, -8, 8);
  check(boxes.some(value => value !== 0));
  check(scores.some(score => score > 0));
  const found: Box[] = [];
  let best = 0.1;
  let zoom: { x: number; y: number } | undefined;
  for (let i = 0; i < scores.length; i++) {
    const score = scores[i]!;
    const x = boxes[4 * i]!, y = boxes[4 * i + 1]!, w = boxes[4 * i + 2]!, h = boxes[4 * i + 3]!;
    if (score >= 0.25) {
      const box = { left: x - w / 2, top: y - h / 2, right: x + w / 2, bottom: y + h / 2 };
      if (!(possible(box) && w <= 2 && h <= 2)) {
        check(score < 0.35);
        continue;
      }
      // Whole keyboards and screens can look like plates. Retain strong
      // detections at any size. A 2x close-up shows a quarter of the area.
      if (w * h * (zoomed ? 0.25 : 1) <= 0.2 || score >= 0.75) found.push(box);
    } else if (score > best && w > 0 && h > 0 && w < 0.12 && h < 0.12) {
      // One overlapping close-up per direction, around the strongest small candidate.
      best = score;
      zoom = { x: Math.max(0, Math.min(0.5, x - 0.25)), y: Math.max(0, Math.min(0.5, y - 0.25)) };
    }
  }
  return { found, zoom };
}

export function fromZoom(b: Box, { x, y }: { x: number; y: number }): Box {
  return { left: x + b.left / 2, top: y + b.top / 2, right: x + b.right / 2, bottom: y + b.bottom / 2 };
}

// YuNet's three grids predict centre offsets and log sizes in grid cells.
// width and height exclude the black padding on the right or bottom.
export function faces(answer: Answers, size: number, width: number, height: number) {
  const hits: (Box & { score: number })[] = [];
  let alive = false;
  for (const stride of [8, 16, 32]) {
    const side = size / stride;
    const count = side * side;
    const scores = read(answer, "cls_" + stride, count, 1, 0, 1);
    const objects = read(answer, "obj_" + stride, count, 1, 0, 1);
    const coords = read(answer, "bbox_" + stride, count, 4, -128, 128);
    read(answer, "kps_" + stride, count, 10, -128, 128);
    check(scores.some(score => score > 0));
    for (let i = 0; i < count; i++) {
      const score = Math.sqrt(scores[i]! * objects[i]!);
      if (score > 0) alive = true;
      if (score < 0.2) continue;
      const x = i % side + coords[4 * i]!;
      const y = Math.floor(i / side) + coords[4 * i + 1]!;
      const w = Math.exp(coords[4 * i + 2]!), h = Math.exp(coords[4 * i + 3]!);
      const sx = stride / width, sy = stride / height;
      const box = { left: (x - w / 2) * sx, top: (y - h / 2) * sy, right: (x + w / 2) * sx, bottom: (y + h / 2) * sy };
      // A weak guess in the black padding, or an impossible one, shows nothing. A sure one there means something is wrong.
      if (!(possible(box) && w <= side * 2 && h <= side * 2)) {
        check(score < sureFace);
        continue;
      }
      hits.push({ ...box, score });
    }
  }
  check(alive);
  return hits;
}

export function undoTurn(box: Box, turns: number): Box {
  for (let i = 0; i < turns; i++) {
    const { left, top, right, bottom } = box;
    box = { left: top, top: 1 - right, right: bottom, bottom: 1 - left };
  }
  return box;
}

// Keep the union of duplicate detections, including the edges of the less certain one.
export function join(boxes: Box[]) {
  const kept: Box[] = [];
  for (const box of boxes) {
    let { left, top, right, bottom } = validate(box);
    for (let i = kept.length - 1; i >= 0; i--) {
      const b = kept[i]!;
      const w = Math.min(right, b.right) - Math.max(left, b.left);
      const h = Math.min(bottom, b.bottom) - Math.max(top, b.top);
      const smaller = Math.min((right - left) * (bottom - top), (b.right - b.left) * (b.bottom - b.top));
      if (w <= 0 || h <= 0 || w * h < 0.5 * smaller) continue;
      left = Math.min(left, b.left);
      top = Math.min(top, b.top);
      right = Math.max(right, b.right);
      bottom = Math.max(bottom, b.bottom);
      kept.splice(i, 1);
    }
    kept.push({ left, top, right, bottom });
  }
  return kept;
}

export function grow(box: Box, pad: number, width: number, height: number) {
  const dx = (box.right - box.left) * pad;
  const dy = (box.bottom - box.top) * pad;
  const left = Math.max(0, Math.floor((box.left - dx) * width));
  const top = Math.max(0, Math.floor((box.top - dy) * height));
  const right = Math.min(width, Math.ceil((box.right + dx) * width));
  const bottom = Math.min(height, Math.ceil((box.bottom + dy) * height));
  check(right > left && bottom > top);
  return { left, top, right, bottom };
}

// Two anchors per cell. The four quadrants hold the same close-up turned
// 0, 90, 180 and 270 degrees. Ignore responses far from each tile's centre.
export function confirmation(answer: Answers) {
  const best = [0, 0, 0, 0];
  for (const stride of [8, 16, 32]) {
    const side = 640 / stride;
    const count = side * side * 2;
    const scores = read(answer, "score_" + stride, count, 1, 0, 1);
    const boxes = read(answer, "bbox_" + stride, count, 4, -128, 128);
    check(scores.some(value => value > 0) && boxes.some(value => value !== 0));
    for (let i = 0; i < count; i += 2) {
      const cell = i / 2;
      const x = (cell % side + 0.5) * 2 / side;
      const y = (Math.floor(cell / side) + 0.5) * 2 / side;
      if (Math.abs(x % 1 - 0.5) >= 0.2 || Math.abs(y % 1 - 0.5) >= 0.2) continue;
      const turn = Math.floor(x) + 2 * Math.floor(y);
      best[turn] = Math.max(best[turn]!, scores[i]!, scores[i + 1]!);
    }
  }
  return best;
}

export type Candidate = Box & { turn: number; score: number };

function overlaps(a: Box, b: Box) {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  const area = (b: Box) => (b.right - b.left) * (b.bottom - b.top);
  return w > 0 && h > 0 && w * h > 0.3 * (area(a) + area(b) - w * h);
}

// Use the strongest candidate for the close-up. Keep the edges of all
// overlapping proposals for painting, including those from other turns.
export function candidates(hits: Candidate[]) {
  const groups: Candidate[][] = [];
  for (const hit of hits.sort((a, b) => b.score - a.score)) {
    const group = groups.find(g => overlaps(g[0]!, hit));
    if (group) group.push(hit);
    else groups.push([hit]);
  }
  return groups;
}

/** The first detector is sure enough above this. The close-ups only decide about weaker finds. */
const sureFace = 0.6;
export const isSure = (group: Candidate[]) => group.some(({ score }) => score >= sureFace);

export function confirmed(group: Candidate[], near: number[], far: number[]) {
  if (isSure(group)) return true;
  // Dials often score well in every direction. Give extra weight to a
  // distinct peak in one direction, without requiring two turns to agree.
  const scores = near.map((value, turn) => {
    let initial = 0;
    for (const hit of group) if (hit.turn === turn) initial = Math.max(initial, hit.score);
    return Math.max(value, far[turn]!) + 0.5 * initial;
  });
  const peak = Math.max(...scores);
  const mean = scores.reduce((a, b) => a + b, 0) / 4;
  return peak + (peak - mean) >= 0.8;
}
