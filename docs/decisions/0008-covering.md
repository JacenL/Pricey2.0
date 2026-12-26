# 0008. Covering faces and plates on the phone

**Hold automatic sending.** [S1.7](../../SPEC.md#1-proof-on-a-real-phone) requires 95% on each measure. Only plates passed in tuning. Under S1.8 I recommend keeping pictures on the phone and checking the clean labels by hand before considering a confirmation step. The lead’s final set is untouched.

## What we measured

[Measure](../../tests/covering/measure.mjs) decodes the returned JPEG in memory. Count a face at least 20 pixels wide or a plate at least 30 pixels wide at sending size, measuring width before turning. At least 90% of the labelled area must have the cover colour.

Mac Chrome, 150 face pictures, 150 plate pictures and 200 marked clean, all listed as [CC BY 2.0](https://creativecommons.org/licenses/by/2.0/legalcode.en). The same pictures appear in each row. Cells give **covered / missed / fully covered**. The last column counts pictures with any mark.

| Turn | Faces (256) | Plates (177) | Smaller plates (33) | Clean marked (200) |
|---|---|---|---|---|
| 0° | 240 / 16 / 239 | 172 / 5 / 169 | 13 / 20 / 9 | 65 |
| 90° | 239 / 17 / 239 | 171 / 6 / 169 | 14 / 19 / 12 | 66 |
| 180° | 240 / 16 / 239 | 170 / 7 / 168 | 14 / 19 / 12 | 64 |
| 270° | 240 / 16 / 239 | 172 / 5 / 170 | 13 / 20 / 10 | 63 |

The one smaller face escaped every time. Across 2,000 runs with five workers, median time was 1.15 s and 95% finished within 1.76 s.

After adding extra checks for invalid answers and failed painting, I repeated one turn per picture, alternating directions. All 500 returned JPEGs. [95% Wilson intervals](https://www.itl.nist.gov/div898/handbook/prc/section2/prc241.htm) are approximate because labels can share a picture.

- Faces covered 240/256, **93.8%** (90.1–96.1%).
- Plates covered 171/177, **96.6%** (92.8–98.4%).
- Clean untouched 134/200, **67.0%** (60.2–73.1%). Missing labels could explain some of the 66 marks.

The lead runs `node tests/covering/measure.mjs <folder>` once on 250 fresh pictures per group in all four directions. [iPhone speed during loading and total network transfer](../../tasks/T-006.md#already-decided) remain unmeasured.

## Choices

In an earlier comparison at 640 pixels with 25% padding, [SCRFD](https://huggingface.co/jeandudey/scrfd-500m-bn) at 0.20, [YuNet](https://github.com/opencv/opencv_zoo/tree/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/face_detection_yunet) at 0.40 and both together covered 244, 237 and 248 of 256 faces by box estimates. They marked 157, 56 and 161 clean pictures. None met both goals. YuNet was smallest (0.23 versus 2.62 MB) and marked fewest.

[Start](../../src/covering/index.ts) after page readiness. The [CPU worker](../../src/covering/worker.ts) checks all four directions with YuNet at 320 and 640 pixels and [Tiny Lens Small 8-bit](https://huggingface.co/tinylens/license-plate-detector-small) at 640, adding [close-ups for small uncertain plates](../../src/covering/answers.ts). Join duplicates, grow each side by 35%, paint solid blocks and make a fresh JPEG up to 1,000 pixels. [Failures](../../tests/covering/worker.test.ts) and [five-second timeouts](../../tests/covering/client.test.ts) return no picture. The caller handles [S3.9 messaging](../../SPEC.md#3-tap-for-the-price).

[Pinned files](../../src/covering/models.json) total 7.33 MB, 3.89 MB with local gzip. Both plate files failed in Chrome on a 64-bit conversion. [Keep the position tables at 32 bits](../../src/covering/positions.ts) in memory and verify both hashes. All 4,500 output numbers matched the original 8-bit file on three synthetic inputs in Node.

## Licences checked

Keep [YuNet’s MIT notice](https://github.com/opencv/opencv_zoo/blob/48b10fa505aeb51fbd127fc60a5c660040e823b7/models/face_detection_yunet/LICENSE). Its [training recipe](https://github.com/ShiqiYu/YuNet.train) uses [WIDER FACE](https://huggingface.co/datasets/CUHK-CSE/wider_face), [CC BY-NC-ND 4.0](https://creativecommons.org/licenses/by-nc-nd/4.0/legalcode.en). Do not redistribute training pictures.

The linked SCRFD and Tiny Lens cards grant [Apache 2.0](https://www.apache.org/licenses/LICENSE-2.0) for weights. Keep notices, licences and change notes. [Open Images](https://storage.googleapis.com/openimages/web/factsfigures_v7.html#licenses) lists [CC BY 2.0 photos](https://creativecommons.org/licenses/by/2.0/legalcode.en) and [CC BY 4.0 labels](https://creativecommons.org/licenses/by/4.0/legalcode.en). Tiny Lens starts from [D-FINE Nano](https://huggingface.co/ustc-community/dfine-nano-coco) trained on [COCO](https://cocodataset.org/dataset/termsofuse.htm) with individual Flickr rights. Earlier [ImageNet](https://www.image-net.org/download) training is [possible](https://github.com/Peterande/D-FINE/blob/master/configs/dfine/include/dfine_hgnetv2.yml), unconfirmed.
