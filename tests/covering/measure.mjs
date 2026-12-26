// node tests/covering/measure.mjs <folder> [--mixed] [--annotations <folder>]  (requires Chrome and the lead's local model files)
// Playwright intercepts every request in memory. No server, saved images or public folder.
import { chromium } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import ts from "typescript";
import { report } from "./report.mjs";
import { views } from "./views.ts";

const root = process.argv[2];
// Optional tuning pass gives each view just one vote, cycling through orientations.
const mixed = process.argv.includes("--mixed");
const annotations = process.argv.indexOf("--annotations");
const jobs = Number(process.env.COVERING_JOBS ?? 1);
const origin = "https://covering.invalid";
const read = file => readFileSync(file, "utf8");

async function load(page, list) {
  const files = new Map();
  const transpile = path => ts.transpileModule(read(path), {
    compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext },
  }).outputText;
  files.set("/scoring", transpile("tests/covering/scoring.ts"));
  for (const name of ["covering/index", "covering/worker", "covering/cover", "covering/answers", "covering/positions", "phone-check/engine", "phone-check/numbers"]) {
    const code = transpile("src/" + name + ".ts");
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
async function measure({ index, boxes, turns, item }) {
  const source = await createImageBitmap(await (await fetch("/picture/" + index)).blob());
  const results = [];
  try {
    const { region, score } = await import("/scoring");
    const view = region(source.width, source.height, boxes, item);
    for (const turn of turns) {
      const w = turn % 2 ? view.height : view.width, h = turn % 2 ? view.width : view.height;
      const canvas = new OffscreenCanvas(w, h);
      const ctx = canvas.getContext("2d");
      ctx.translate(w / 2, h / 2);
      ctx.rotate(turn * Math.PI / 2);
      ctx.drawImage(source, view.left, view.top, view.width, view.height, -view.width / 2, -view.height / 2, view.width, view.height);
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
      const scores = score(width, height, view.boxes, out.getImageData(0, 0, width, height).data);
      results.push({ elapsed, faces, plates, scores });
    }
  } finally { source.close(); }
  return results;
}

async function main() {
  if (annotations !== -1 && !process.argv[annotations + 1]) throw new Error("Missing annotations folder");
  const list = views(root, annotations === -1 ? undefined : process.argv[annotations + 1]);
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
        const { boxes, group, crop } = list[index];
        const turns = mixed ? [index % 4] : [0, 1, 2, 3];
        const rows = await page.evaluate(measure, { index, boxes, turns, item: crop });
        results.push(rows.map(row => ({ ...row, group, view: crop ? "item" : "whole" })));
      }
    }));
    report(results, mixed, jobs);
  } finally { await browser.close(); }
}

main().catch(() => {
  console.error("Measurement failed. Check Chrome, local files and worker readiness. No partial scores.");
  process.exitCode = 1;
});
