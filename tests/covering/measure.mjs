// node tests/covering/measure.mjs <folder>  (requires Chrome and the lead's local model files)
// Playwright intercepts every request in memory. No server, saved images or public folder.
import { chromium } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import ts from "typescript";

const root = process.argv[2];
// Optional tuning pass gives each source just one vote, cycling through orientations.
const mixed = process.argv[3] === "--mixed";
const jobs = Number(process.env.COVERING_JOBS ?? 1);
const origin = "https://covering.invalid";
const read = file => readFileSync(file, "utf8");

async function load(page, list) {
  const files = new Map();
  for (const name of ["covering/index", "covering/worker", "covering/answers", "covering/positions", "phone-check/engine", "phone-check/numbers"]) {
    const code = ts.transpileModule(read("src/" + name + ".ts"), {
      compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext },
    }).outputText;
    files.set("/" + name, code);
    files.set("/" + name + ".ts", code);
  }
  for (const name of ["covering", "phone-check"]) {
    files.set("/" + name + "/models.json", "export default " + read("src/" + name + "/models.json"));
  }
  const models = Object.values(JSON.parse(read("src/covering/models.json")));
  await page.context().route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const path = url.pathname;
    const send = (body, contentType) => route.fulfill({ body, contentType, headers: { "cache-control": "no-store" } });
    if (path === "/") return send("<!doctype html>", "text/html");
    if (files.has(path)) return send(files.get(path), "text/javascript");
    if (/^\/runtime\/ort[\w.-]+\.(wasm|mjs)$/.test(path)) {
      return send(readFileSync("node_modules/onnxruntime-web/dist/" + basename(path)),
        path.endsWith(".wasm") ? "application/wasm" : "text/javascript");
    }
    const model = models.find(m => path === "/models/" + m.file);
    if (model) return send(readFileSync(join(root, "../files", model.file)), "application/octet-stream");
    if (/^\/picture\/\d+$/.test(path)) {
      const item = list[Number(basename(path))];
      return send(readFileSync(join(root, "pictures", basename(item.file))), "image/jpeg");
    }
    return route.abort();
  });
  await page.goto(origin);
  await page.evaluate(async () => {
    const { startCovering } = await import("/covering/index");
    window.checker = await startCovering(() => { });
  });
}

// Read the re-encoded JPEG, allowing a small change in the solid colour from JPEG compression.
async function measure({ index, boxes, turns }) {
  const source = await createImageBitmap(await (await fetch("/picture/" + index)).blob());
  const results = [];
  try {
    for (const turn of turns) {
      const w = turn % 2 ? source.height : source.width, h = turn % 2 ? source.width : source.height;
      const canvas = new OffscreenCanvas(w, h);
      const ctx = canvas.getContext("2d");
      ctx.translate(w / 2, h / 2);
      ctx.rotate(turn * Math.PI / 2);
      ctx.drawImage(source, -source.width / 2, -source.height / 2);
      const crop = canvas.transferToImageBitmap();
      const start = performance.now();
      let result;
      try {
        result = await window.checker.cover(crop);
      } catch {
        results.push({ blocked: true });
        window.checker.stop();
        const { startCovering } = await import("/covering/index");
        window.checker = await startCovering(() => { });
        continue;
      }
      const { picture, faces, plates } = result;
      const elapsed = performance.now() - start;
      const sent = await createImageBitmap(picture);
      if (Math.max(sent.width, sent.height) > 1000) throw new Error("Oversize");
      const width = turn % 2 ? sent.height : sent.width, height = turn % 2 ? sent.width : sent.height;
      const out = new OffscreenCanvas(width, height).getContext("2d");
      out.translate(width / 2, height / 2);
      out.rotate(-turn * Math.PI / 2);
      out.drawImage(sent, -sent.width / 2, -sent.height / 2);
      sent.close();
      const scores = boxes.map(({ x, y, w, h, what }) => {
        const left = Math.floor(x * width), top = Math.floor(y * height);
        const right = Math.min(width, Math.ceil((x + w) * width)), bottom = Math.min(height, Math.ceil((y + h) * height));
        const pixels = out.getImageData(left, top, right - left, bottom - top).data;
        let covered = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          if (Math.abs(pixels[i] - 104) <= 12 && Math.abs(pixels[i + 1] - 32) <= 12 && Math.abs(pixels[i + 2] - 192) <= 12) covered++;
        }
        return { what, small: w * width < (what === "face" ? 20 : 30), share: covered * 4 / pixels.length };
      });
      results.push({ elapsed, faces, plates, scores });
    }
  } finally { source.close(); }
  return results;
}

function interval(n, total) {
  if (!total) return "0/0";
  const z = 1.96, p = n / total, den = 1 + z * z / total;
  const middle = (p + z * z / (2 * total)) / den;
  const margin = z * Math.sqrt((p * (1 - p) + z * z / (4 * total)) / total) / den;
  const percent = x => (100 * Math.max(0, Math.min(1, x))).toFixed(1);
  return n + "/" + total + " " + percent(p) + "% [" + percent(middle - margin) + ", " + percent(middle + margin) + "]";
}

function report(results) {
  // Each direction gets its own interval. Repeated views are not independent trials.
  for (let turn = 0; turn < (mixed ? 1 : 4); turn++) {
    const label = mixed ? "mixed" : turn * 90;
    const attempted = results.map(row => row[turn]);
    const rows = attempted.filter(row => !row.blocked);
    const blocked = attempted.filter(row => row.blocked);
    console.log(label, "sent", rows.length, "blocked", blocked.length,
      ...["face", "plate", "clean"].flatMap(group => [group, blocked.filter(r => r.group === group).length]));
    if (blocked.length) process.exitCode = 1;
    const scores = rows.flatMap(row => row.scores);
    for (const what of ["face", "plate"]) for (const small of [false, true]) {
      const set = scores.filter(s => s.what === what && s.small === small);
      const covered = set.filter(s => s.share >= .9).length;
      const full = set.filter(s => s.share === 1).length;
      console.log(label, what, small ? "small" : "large", "covered", interval(covered, set.length),
        "missed", set.length - covered, "complete", interval(full, set.length));
    }
    const clean = rows.filter(r => r.group === "clean");
    const wrong = clean.filter(r => r.faces || r.plates).length;
    console.log(label, "clean untouched", interval(clean.length - wrong, clean.length),
      "wrong", interval(wrong, clean.length), "face", clean.filter(r => r.faces).length, "plate", clean.filter(r => r.plates).length);
  }
  const times = results.flat().filter(r => !r.blocked).map(r => r.elapsed).sort((a, b) => a - b);
  if (!times.length) return;
  const percentile = p => Math.round(times[Math.ceil(times.length * p) - 1]);
  console.log("pictures", results.length, "runs", times.length, "workers", jobs, "ms median", percentile(.5), "p95", percentile(.95));
}

async function main() {
  const list = JSON.parse(read(join(root, "pictures.json")));
  if (!list.length || !Number.isSafeInteger(jobs) || jobs < 1) throw new Error();
  process.env.TMPDIR = resolve(".pnpm-store");
  mkdirSync(process.env.TMPDIR, { recursive: true });
  const browser = await chromium.launch({ channel: "chrome", chromiumSandbox: true });
  try {
    let next = 0;
    const results = [];
    await Promise.all(Array.from({ length: jobs }, async () => {
      const page = await browser.newPage();
      await load(page, list);
      while (next < list.length) {
        const index = next++;
        const { boxes, group } = list[index];
        const turns = mixed ? [index % 4] : [0, 1, 2, 3];
        const rows = await page.evaluate(measure, { index, boxes, turns });
        results.push(rows.map(row => ({ ...row, group })));
      }
    }));
    report(results);
  } finally { await browser.close(); }
}

main().catch(() => {
  console.error("Measurement failed. Check Chrome, local files and worker readiness. No partial scores.");
  process.exitCode = 1;
});
