import { floatPositions } from "./positions";
import { download, downloadRuntime, loadRuntime, runtime } from "../phone-check/engine";
import { makeCover } from "./cover";
import models from "./models.json";

export type Result = { picture: Blob; faces: number; plates: number };
export type Reply = { kind: "progress"; bytes: number } | { kind: "testing" | "ready" | "failed" } | { kind: "covered"; result: Result };
const reply = (message: Reply) => self.postMessage(message);

async function load() {
  const progress = (bytes: number) => reply({ kind: "progress", bytes });
  const ort = await loadRuntime(runtime().file, progress);
  const wasm = ort.env.wasm;
  wasm.numThreads = 1;
  const base = "/runtime/ort-wasm-simd-threaded." + (runtime().name === "JSPI" ? "jspi" : "asyncify");
  const glue = URL.createObjectURL(await downloadRuntime(base + ".mjs", progress));
  async function open(model: typeof models.plate) {
    const data = await download("/models/" + model.file, model.bytes, model.sha256, progress);
    const weights = model === models.plate ? await floatPositions(data) : data;
    return ort.InferenceSession.create(weights, { executionProviders: ["wasm"] });
  }
  try {
    wasm.wasmPaths = { mjs: glue };
    wasm.wasmBinary = await (await downloadRuntime(base + ".wasm", progress)).arrayBuffer();
    const sessions = { yunet: await open(models.yunet), scrfd: await open(models.scrfd), plate: await open(models.plate) };
    return { ort, sessions };
  } finally {
    URL.revokeObjectURL(glue);
    wasm.wasmBinary = undefined;
  }
}

async function start() {
  const { ort, sessions } = await load();
  reply({ kind: "testing" });
  return makeCover(ort, sessions);
}

let cover: Awaited<ReturnType<typeof start>> | undefined;
self.onmessage = async ({ data }: MessageEvent<ImageBitmap | null>) => {
  try {
    if (data === null) {
      cover = await start();
      reply({ kind: "ready" });
    } else if (cover) {
      reply({ kind: "covered", result: await cover(data) });
    } else reply({ kind: "failed" });
  } catch {
    reply({ kind: "failed" });
  } finally {
    data?.close();
  }
};
