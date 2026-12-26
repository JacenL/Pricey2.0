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

function validate(box: Box) {
  const { left, top, right, bottom } = box;
  check([left, top, right, bottom].every(Number.isFinite));
  check(left < right && top < bottom && left < 1 && top < 1 && right > 0 && bottom > 0);
  return box;
}

export function plates(answer: Answers) {
  const scores = read(answer, "scores", 300, 1, 0, 1);
  // D-FINE's raw proposals can extend outside the image and even have negative
  // widths at low scores. A selected detection must have a real area on the crop.
  const boxes = read(answer, "boxes", 300, 4, -8, 8);
  check(boxes.some(value => value !== 0));
  check(scores.some(score => score > 0));
  const found: Box[] = [];
  let best = 0.1;
  let zoom: { x: number; y: number } | undefined;
  for (let i = 0; i < scores.length; i++) {
    const score = scores[i]!;
    const x = boxes[4 * i]!, y = boxes[4 * i + 1]!, w = boxes[4 * i + 2]!, h = boxes[4 * i + 3]!;
    if (score >= 0.4) {
      check(w <= 2 && h <= 2);
      found.push(validate({ left: x - w / 2, top: y - h / 2, right: x + w / 2, bottom: y + h / 2 }));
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
export function faces(answer: Answers, size: number, width: number, height: number): Box[] {
  const hits: Box[] = [];
  const cutoff = size === 320 ? 0.5 : 0.55;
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
      if (score < cutoff) continue;
      const x = i % side + coords[4 * i]!;
      const y = Math.floor(i / side) + coords[4 * i + 1]!;
      const w = Math.exp(coords[4 * i + 2]!), h = Math.exp(coords[4 * i + 3]!);
      check(w <= side * 2 && h <= side * 2);
      const sx = stride / width, sy = stride / height;
      hits.push(validate({ left: (x - w / 2) * sx, top: (y - h / 2) * sy, right: (x + w / 2) * sx, bottom: (y + h / 2) * sy }));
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
