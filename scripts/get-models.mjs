// Usage: node scripts/get-models.mjs [FOLDER...]
// Puts the model files and the browser runtime in public/, where git ignores them.
// It looks in the given folders first, by content, and downloads the rest. Every file must match its SHA-256.
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const models = JSON.parse(readFileSync("src/phone-check/models.json", "utf8"));
const sha256 = (data) => createHash("sha256").update(data).digest("hex");
const folders = process.argv.slice(2);
mkdirSync("public/models", { recursive: true });
mkdirSync("public/runtime", { recursive: true });

function findLocal({ bytes, sha256: want }) {
  for (const folder of folders) {
    for (const name of readdirSync(folder, { recursive: true })) {
      const path = join(folder, name);
      if (path.endsWith(".onnx") && statSync(path).size === bytes && sha256(readFileSync(path)) === want) return path;
    }
  }
}

let missing = 0;
for (const model of Object.values(models)) {
  const target = join("public/models", model.file);
  if (existsSync(target) && sha256(readFileSync(target)) === model.sha256) continue;
  const local = findLocal(model);
  if (local) {
    copyFileSync(local, target);
  } else if (model.source) {
    const answer = await fetch(model.source);
    if (!answer.ok) throw new Error(`${model.file}: the download answered ${answer.status}`);
    const data = Buffer.from(await answer.arrayBuffer());
    if (sha256(data) !== model.sha256) throw new Error(`${model.file}: the download does not match its SHA-256`);
    writeFileSync(target, data);
  } else {
    console.error(`${model.file}: not found, and it has no download address yet`);
    missing += 1;
    continue;
  }
  console.log(`Ready: ${model.file}`);
}

for (const file of ["ort.jspi.min.mjs", "ort-wasm-simd-threaded.jspi.mjs", "ort-wasm-simd-threaded.jspi.wasm", "ort.webgpu.min.mjs", "ort-wasm-simd-threaded.asyncify.mjs", "ort-wasm-simd-threaded.asyncify.wasm"]) {
  copyFileSync(join("node_modules/onnxruntime-web/dist", file), join("public/runtime", file));
}
process.exit(missing ? 1 : 0);
