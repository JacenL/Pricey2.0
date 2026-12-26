import { fingerprintWorks } from "@/catalogue/fingerprint";
import type { Sample } from "./engine";
import { agreement, BOX_ROWS, boxesWork, boxGap, type ModelBox } from "./numbers";
import reference from "./reference.json";

/** Compression can break a model on one device without any error, so every device answers for two made-up pictures. */
export function compareWithMac(sample: Sample) {
  const print = fingerprintWorks(sample.fingerprint, reference.fingerprint.length) ? agreement(sample.fingerprint, reference.fingerprint) : NaN;
  const { score, place } = boxesWork(sample.boxes, BOX_ROWS) ? boxGap(sample.boxes, reference.boxes as ModelBox[]) : { score: NaN, place: NaN };
  return { print, score, place, samePrint: print > 0.999, sameBoxes: score < 0.2 && place < 0.02 };
}
