import type { Found, Sample } from "../vision/engine";
import { startLink } from "../vision/link";
import models from "../vision/models.json";
import { downloads } from "../vision/numbers";
import { sizesKnown, totalMegabytes } from "./numbers";

export type Client = {
  megabytes: number;
  sizeKnown: boolean;
  seconds: number;
  halfPrecision: boolean;
  runtime: string;
  sample: Sample;
  boxes(frame: ImageBitmap): Promise<Found>;
  tap(frame: ImageBitmap): Promise<number[]>;
};

const BIG_FILES = [models.boxes.file, models.fingerprint.file, ".wasm"];

/** Loads the models in a background worker, so the page stays smooth. Time counts from the first moment. */
export async function startClient(onMegabytes: (total: number) => void): Promise<Client> {
  const began = performance.now();
  let bytes = 0;
  const { started: { downloads: loaded, ...started }, send } = await startLink((more) => onMegabytes((bytes += more) / 1e6));
  const files = [...loaded, ...downloads(performance)];
  return {
    ...started,
    megabytes: totalMegabytes(files),
    sizeKnown: sizesKnown(files, BIG_FILES),
    seconds: (performance.now() - began) / 1000,
    boxes: (frame) => send({ job: "boxes" }, frame),
    tap: (frame) => send({ job: "tap" }, frame),
  };
}
