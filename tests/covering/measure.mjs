// node tests/covering/measure.mjs <folder> [--mixed] [--annotations <folder>]  (requires Chrome and the lead's local model files)
// Playwright intercepts every request in memory. No server, saved images or public folder.
// node tests/covering/measure.mjs --check  loads every module it serves and starts the loader, without Chrome, pictures or models.
import { chromium } from "@playwright/test";
import { existsSync, readFileSync, mkdirSync } from "node:fs";
import { registerHooks } from "node:module";
import { basename, join, posix, resolve } from "node:path";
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

// The covering, its worker and everything they import, by the path they are served at. A page knows no "@/", so that
// becomes a path from the root.
function modules() {
  const files = new Map();
  function add(path, file = "src" + path + ".ts") {
    if (files.has(path)) return;
    if (path.endsWith(".json")) return files.set(path, "export default " + read("src" + path));
    if (!existsSync(file)) throw new Error("Nothing to serve at " + path);
    let code = ts.transpileModule(read(file), {
      compilerOptions: { target: ts.ScriptTarget.ES2023, module: ts.ModuleKind.ESNext },
    }).outputText;
    const imports = ts.preProcessFile(code).importedFiles.map(({ fileName, pos, end }) => {
      if (!/^(@|\.\.?)\//.test(fileName)) throw new Error(file + " imports " + fileName + ", which is not served");
      return { pos, end, to: fileName.startsWith("@/") ? fileName.slice(1) : posix.join(posix.dirname(path), fileName) };
    });
    // The last one first, so the places of the others stay right. A place starts at the opening quote.
    for (const { pos, to } of imports.toReversed()) {
      const quote = code[pos];
      code = code.slice(0, pos + 1) + to + code.slice(code.indexOf(quote, pos + 1));
    }
    files.set(path, code);
    for (const { to } of imports) add(to);
  }
  add("/scoring", "tests/covering/scoring.ts");
  add("/covering/index");
  // It starts the worker by its file name.
  add("/covering/worker");
  files.set("/covering/worker.ts", files.get("/covering/worker"));
  return files;
}

const runtimeFile = path => /^\/runtime\/ort[\w.-]+\.(wasm|mjs)$/.test(path) ? "node_modules/onnxruntime-web/dist/" + basename(path) : undefined;

async function load(page, list) {
  const files = modules();
  const models = Object.values(JSON.parse(read("src/covering/models.json")));
  await page.context().route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const path = url.pathname;
    const send = (body, contentType) => route.fulfill({ body, contentType, headers: { "cache-control": "no-store" } });
    if (path === "/") return send("<!doctype html>", "text/html");
    if (files.has(path)) return send(files.get(path), "text/javascript");
    if (runtimeFile(path)) return send(readFileSync(runtimeFile(path)), path.endsWith(".wasm") ? "application/wasm" : "text/javascript");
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

// Node loads the same files a page would get. The worker then runs until it needs a real page.
async function check() {
  const files = modules();
  registerHooks({
    resolve: (name, context, next) => name.startsWith(origin) || context.parentURL?.startsWith(origin)
      ? { url: new URL(name, context.parentURL).href, format: "module", shortCircuit: true } : next(name, context),
    load(url, context, next) {
      if (!url.startsWith(origin)) return next(url, context);
      const source = files.get(new URL(url).pathname);
      if (source === undefined) throw new Error(url + " is not served");
      return { source, format: "module", shortCircuit: true };
    },
  });
  const asked = [], replies = [];
  globalThis.self = { postMessage: ({ kind }) => replies.push(kind) };
  globalThis.fetch = async path => {
    asked.push(path);
    return runtimeFile(path) && existsSync(runtimeFile(path)) ? new Response(readFileSync(runtimeFile(path))) : new Response(null, { status: 404 });
  };
  for (const path of files.keys()) {
    const loaded = await import(origin + path);
    console.log("loaded " + path + " (" + Object.keys(loaded).join(", ") + ")");
  }
  await self.onmessage({ data: null });
  if (!replies.includes("progress")) throw new Error("The loader did not start");
  console.log("The loader started and read " + asked.join(", ") + ". Without a page it stops there.");
}

async function main() {
  if (process.argv.includes("--check")) return check();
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

main().catch(error => {
  console.error(process.argv.includes("--check") ? error :"Measurement failed. Check Chrome, local files and worker readiness. No partial scores.");
  process.exitCode = 1;
});
