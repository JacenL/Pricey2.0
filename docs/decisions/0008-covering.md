# 0008. Covering faces and plates on the phone

**Decided by the owner on 25 December 2026:** cover on the phone, and ask only when something was covered. When the tools cover anything, the app shows the exact covered JPEG before it is sent, and the person can send it, try another angle or type the name. When nothing is covered, the picture goes without asking, except where [S2.3](../../SPEC.md) asks anyway. A failed check still blocks sending.

Two rounds of tuning met both 95% goals but marked 43 of 192 clean crops, well above the old limit of nine, so [S1.8](../../SPEC.md#1-proof-on-a-real-phone) sent the choice to the owner. The builder advised asking before every send. The price of the owner's choice: when the tools miss a face and cover nothing else, that picture goes without anyone seeing it first.

## Round 2 tuning on the Mac

Chrome aborted in the sandbox. [Node](../../tests/covering/node.mjs) ran the [covering code](../../src/covering/cover.ts) and [scored decoded JPEGs](../../tests/covering/scoring.ts). Its software canvas and Sharp can differ from browser resampling and encoding. The final set is untouched.

We excluded eight mislabeled clean scenes from 500 [Open Images](https://storage.googleapis.com/openimages/web/factsfigures_v7.html#licenses) photos. All 637 views returned JPEGs, one turn each cycling through 0°, 90°, 180° and 270°. Count visible labels at least 20 pixels wide for faces or 30 for plates before turning at sending size. Require 90% solid coverage. [95% Wilson intervals](https://www.itl.nist.gov/div898/handbook/prc/section2/prc241.htm) are approximate because labels can share a photo. Plate rows overlap and must stay separate.

| View | Success | Missed or wrongly marked | Fully covered | Rate (95% interval) |
|---|---:|---:|---:|---:|
| Faces, 150 whole photos | 246/256 | 10 | 244 | 96.1% (93.0–97.9%) |
| Plates, 150 whole photos | 173/177 | 4 | 171 | 97.7% (94.3–99.1%) |
| Plates, 145 item crops | 159/164 | 5 | 159 | 97.0% (93.1–98.7%) |
| Clean crops untouched | 149/192 | 43 | — | 77.6% (71.2–82.9%) |

False marks affected 18 crops for faces and 31 for plates, six in both groups. Below the width limits, coverage was 0/1 face, 13/33 whole-photo plates and 12/27 cropped plates.

Four workers took **1.306 s median**, 2.139 s at the 95th percentile, over the 1.15 s target. One worker on every ninth view (71 runs) took **1.138 s median**, 1.816 s at the 95th percentile. Browser timing, iPhone box speed during loading and total transfer remain unverified.

## What changed and what it cost

These are upright box estimates from a separate tuning pass.

- **Faces.** Round 1 settings covered 241/256 and marked 29/192 clean crops. Lowering [YuNet](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/face_detection_yunet) to 0.30 at 320 and 640 pixels gave 249 and 83. [SCRFD](https://huggingface.co/jeandudey/scrfd-500m-bn) confirmation with wider padding gave 246 and 14. A stricter cutoff of 1.15 gave 244 and eight. Keep 1.0 to protect two more faces. [Score](../../src/covering/answers.ts) each turn by adding half the YuNet score to the better SCRFD close-up (1.6× or 2.5×). Twice the peak minus the mean favours one clear orientation over a dial. After eight groups, cover all further candidates.
- **Plates.** Requiring [Tiny Lens Small 8-bit](https://huggingface.co/tinylens/license-plate-detector-small) to score 0.40 again on a close-up three times the longer side cut false marks from 34 to seven but dropped whole-photo coverage from 173 to 147 and crop coverage from 157 to 133. Keep the extra searches for small uncertain plates. Use 0.35 generally and 0.75 above one fifth of image area. The size rule alone cleared 11 of 35 wrongly marked crops with no observed loss, but could miss a real close-up.
- **Vehicles.** At 15% confidence on any vehicle class, the 448-pixel Objects365 box model saw no vehicle for 0, 1, 1 and 6 of 177 eligible plates respectively across the four turns. Always check for plates.

[Worker](../../src/covering/worker.ts) startup checks all three files. [Failures](../../tests/covering/worker.test.ts) and [timeouts](../../tests/covering/client.test.ts) return no picture. Paint flat blocks with 45% padding per side for faces and 35% for plates. Re-encode up to 1,000 pixels. [Pinned hashes](../../src/covering/models.json) cover 9.96 MB of weights, 6.12 MB with local gzip. Keep the verified [32-bit position conversion](../../src/covering/positions.ts) for Chrome.

## Reproduction and licences

Run `COVERING_JOBS=4 node tests/covering/node.mjs private/covering/tune private/covering/round-2`. Append `--timing` for the single-worker sample. For [Chrome](../../tests/covering/measure.mjs) run `node tests/covering/measure.mjs private/covering/tune --annotations private/covering/round-2 --mixed`. Omit `--mixed` for four separate turns. Fresh manifests may supply `crop` as fractional x, y, w, h including the 10% margin. Omit tuning annotations for fresh sets.

Keep [YuNet’s MIT notice](https://github.com/opencv/opencv_zoo/blob/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/face_detection_yunet/LICENSE) and [Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0) licences, notices and change notes for SCRFD and Tiny Lens. Open Images lists CC BY 2.0 photos and CC BY 4.0 labels. Do not redistribute training pictures, including [WIDER FACE](https://huggingface.co/datasets/CUHK-CSE/wider_face) used by [YuNet](https://github.com/ShiqiYu/YuNet.train). Tiny Lens starts from [D-FINE Nano](https://huggingface.co/ustc-community/dfine-nano-coco) trained on [COCO](https://cocodataset.org/dataset/termsofuse.htm) with individual Flickr rights.
