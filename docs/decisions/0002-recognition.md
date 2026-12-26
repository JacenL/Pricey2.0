# 0002: How items are recognised
Status: accepted, 25 December 2026. Feature 1 tests it.

## Decision
1. A small detector in the browser draws the boxes and says what kind of thing each is. If someone taps where there is no box, the phone looks again around the tap for one clear item. No clear item, or the tap is on a person, pet or background: nothing is matched or sent. Unknown kind: ask before sending a picture (S2.3, S2.6).
2. On a tap, the browser computes a fingerprint of the crop and sends only those numbers to the server.
3. The server finds the nearest known looks in Postgres. The answer counts only if it is close enough on its own AND clearly ahead of the next look (S3.1). Versions of the same look never compete with each other. Both thresholds are tuned on the practice set, including things outside the database (S1.4). An item with a near twin never gets an instant answer: it goes to step 4 (see "Near twins").
4. No clear winner: the browser covers faces and plates and sends the crop. The server gives Claude the nearest known looks, plus the names of up to 20 discovered items of the same kind that have a source, and asks it to choose one or name a new maker, model and version (S3.2, S3.4). It may answer "version not known", and must when the version cannot be seen. This step has no web search.
5. Named but no price: the server first checks whether the same maker, model and version is already saved, ignoring spelling differences such as spaces and capitals. If not, the person confirms the name, and only then a separate call searches the web using those three fields. It checks the sources and saves the item as discovered (S3.3, S5.3, S5.5).

## Why
- Steps 1 to 3 cost nothing per use and keep pictures on the phone.
- Matching on the server lets the database grow without a bigger download.
- Giving Claude the nearest matches should beat asking it to name an item from nothing.

## Not known yet
- Whether the iPhone stays fast enough once outlines are drawn, the covering tools are loaded and the database is asked. The margin for boxes is thin (see "iPhone tests").
- Whether fingerprints can tell lookalikes apart, such as two black keyboards. This is the biggest risk to accuracy. Published tests of exact-item matching show even larger models struggle in very big collections (ILIAS, 2025). Ours is far smaller. If they cannot, more taps go to step 4, which is slower and costs money.
- Whether the models chosen below reach the targets on the owner's own items, and on watches, sneakers and electronics, which are untested.
- If fingerprints made on the phone are not good enough: run a larger model on our own server. The picture would then reach our server, not an AI company, and would not be kept. That changes S3.1, so the owner decides.
- Which tools find faces and license plates, their size, and how many they miss (S1.7). A general object detector does not know either.
- How many taps will need Claude. That depends on how many items have a near twin, and it decides how long the credit lasts.

## Near twins (25 December 2026)
Near twins are different looks that are easy to confuse: another generation or another size. Examples: two generations of the same car, or a phone and its larger model. Versions of one look, such as two storage sizes, are never near twins. Nobody can see the difference, so they share one answer and the tag shows the range of their prices (S3.6).

**Decision (agreed with the owner):**
- The phone answers alone only when the best match has no near twin.
- Claude Opus 5.6 at low effort decides between near twins. It gets the crop and the five nearest looks by name, with up to two reference photos each, and may answer "none" or "unsure".
- If Claude is not sure, or paid calls are paused, the app shows up to three choices (S3.5).
- We store no reference photos and our server does not open their links (0003). The server gives Claude the links, and Anthropic fetches the pictures. On 25 December 2026 this worked for all 44 links tried from six makers' and shops' sites, usually in about a second. Wikimedia refuses it, so its photos can be used for fingerprints but not here.
- If a link fails, that photo is left out and the question is asked once more without it. A look with no working photo is sent by name only. A look without a photo can only become one of the choices, never the one answer. (Changed on 26 December 2026: before, Claude was not asked when fewer than two looks had a photo. But it must also name things nobody has added yet, S3.3.)
- Record the size of every reference picture and prefer a link to a small version, about 500 pixels. Makers' full-size pictures took 350 to 3,200 tokens each, so ten of them could cost five times as much as the test below. The server leaves out pictures that would break the limit for one call.
- A near twin counts even when it is not in the database. Whoever adds an item also records whether it has near twins.

**The test:** 27 photos of nine of the owner's items, matched against product photos of those items and 18 look-alikes among 1,149 items. In 33 more questions the right product was left out. The phone's five nearest looks held the right one in 25 of the 27.

| | Answered | Right when answered | Refused when missing | Middle time | Cost per question |
|---|---|---|---|---|---|
| Phone alone | 5 of 27 | 3 of 5 | 23 of 33 | | none |
| Haiku 5.5, medium effort | 18 of 27 | 17 of 18 | 25 of 33 | 3.8 s | $0.0006 |
| Sonnet 5.6, low effort | 15 of 27 | 15 of 15 | 33 of 33 | 3.4 s | $0.009 |
| Opus 5.6, low effort | 20 of 27 | 20 of 20 | 33 of 33 | 2.1 s | $0.016 |

- This is a small test: three photos per item, one prompt. A perfect 20 of 20 still allows a true rate of about 86%. It does not replace the full test in SPEC.md.
- The times leave out the phone's upload, our own server and fetching the reference photos. In this test the photos were sent along, at most 448 pixels wide or high.
- **With paid AI off** an item with a near twin gets up to three choices (S6.4, changed by the owner on 25 December 2026). All other known items still get one answer. That means the same as with paid AI on: one answer when the match is sure enough (step 3). S3.5 always applies, so an unsure match shows choices or asks for another angle, and never a guess. SPEC.md also asks for one answer for at least 80% of known items with paid AI off. **That goal stays for now, and only the owner may change it.** So every accuracy report shows how much near twins cost: the share of known items with a near twin, the share nobody has checked for twins yet, and the answer rate with paid AI off three times: for all known items, for those without a twin, and as it would be if twins did not matter. The first report comes with the first items of the catalogue.
- Tried first, and not enough: four larger fingerprint models, comparing photos patch by patch, and better item descriptions. One item never came first with any of them.
- PE-Core base at 224 pixels is better than the small model (public objects 93% against 90% right first, cars 79% against 75%), but takes about 94 MB in 8 bit. The limit is 60 MB for everything. Look at it again if too many taps need Claude.

## Models to try on the phone (measured on a Mac, 25 December 2026)
- Boxes: D-FINE small trained on Objects365, 16 MB. It knows 365 kinds of things, including watches, sneakers, headphones, cameras, laptops, phones, tablets and cars. Its code is Apache 2.0. The Objects365 site offers the dataset "for the academic purpose only", so this suits a free hobby project but must be looked at again before any commercial use. Fallback: D-FINE nano trained on COCO, 5 to 8 MB, which knows only 80 kinds.
- Fingerprints: Meta's Perception Encoder, PE-Core small at 384 pixels, Apache 2.0, 33 MB. This replaces DINOv2 small.
- Runner-up for fingerprints: SigLIP2 base. Better on cars, but its smallest working file is 55 MB, which breaks the 60 MB limit.
- Ruled out: MobileCLIP2 (research-only licence), RF-DETR nano (about 100 MB before compression).

"Answered", "right" and "refused" are the shares in S1.3 and S1.4 (goals 80, 95 and 90). Thresholds were set on half of the photos and judged on the other half, with 30% of the items taken out as unknowns.

| Fingerprints | Everyday objects: right item first | answered / right / refused | Cars: right first, photos only | with names |
|---|---|---|---|---|
| DINOv2 small | 60% | 42 / 94 / 88 | not measured in full size | |
| SigLIP2 base, 55 MB | 77% | 60 / 98 / 91 | 77% | 88% |
| PE-Core small, 8-bit | 76% | 56 / 98 / 91 | 72% | 86% |

- Everyday objects: 1,000 objects from the public ILIAS set, one clean reference photo each, against real cluttered photos. Cars: 122 models from the public Stanford Cars set, four reference photos each, many models nearly identical.
- No model reaches 80% answered yet. More reference photos, names and a shared scoring layer are the next things to try.
- These are public photos that the models may have seen in training, so real results may be lower. The owner's own photos decide.

What we learned:
- Compression can break a model without any error. Our own 4-bit files lost accuracy, a published 8-bit SigLIP2 file fell from 80% to 38%, and every half-precision version of the box model gave wrong boxes on the graphics chip while looking fine on the processor. So each file is checked on the device against known answers, and the check is part of the test page.
- `scripts/compress-models.py` makes the two files: 8-bit tables, and other weights stored in half precision but calculated in full precision.
- Matching uses photos and the written name of a look. A name may reorder candidates, but never makes up for a photo that is not close enough or not clearly ahead of the next look.
- Any trained layer must work for looks added later, so it is tested on whole looks kept out of its training.
- The iPhone speed check comes before the big database is built, because every stored fingerprint depends on the model.

## iPhone tests (25 December 2026, the owner's iPhone, Safari 27.0.1)
| | First version | After the two changes below | Final version (`4d6944f`) | Goal |
|---|---|---|---|---|
| Box updates per second | 3 (middle), 1 (worst) | 11 (middle), 8 (worst) | 11 (middle), 8 (worst) | 10 (middle) |
| One box model run, with the camera | 241 ms | 79 ms | 79 ms | |
| Tap to fingerprint, without the database | 0.48 s (middle), 0.85 s (95%) | 0.27 s, 0.38 s | 0.25 s, 0.37 s | 0.5 s and 1 s for the whole answer |
| Pictures with at least one box | 99% | 99% | 98% | |
| Same answers as the Mac | yes | yes | yes | yes |
| Reloads by Safari | 3 in three tries | none in one try | none in one try | none |

In the first version, two earlier tries ended with Safari reloading the page, once while loading and once at the start of the test. It reloaded again after the third.

- Cause of the reloads, as far as we can tell: the browser runtime we used pauses WebAssembly with "asyncify". Safari's memory then grows until it ends the page, even when idle (WebKit bug 304810, ONNX Runtime issue 26827). Safari 27 has a newer way, JSPI, and the runtime has a build for it. The page now uses that build when the browser can, and the reloads were gone in the next two tests. We changed two things at once, so the picture size may have helped too. Older Safari versions still get the old build and may crash.
- Boxes are now found in a 448 pixel picture instead of 640. On 257 labelled objects in cluttered photos, a box that fits was found (at least 30% sure) for 67% at 640, 68% at 512, 70% at 448, 57% at 384 and 42% at 320. On the Mac, 448 takes 19 ms instead of 31. On the iPhone the model alone takes 74 ms at 448, 63 at 384 and 51 at 320.
- Safari can hide the sizes of cached files. The whole download from the Vercel test site, measured in desktop Chromium at `e9d202f`, is 44.0 MB. The earlier 54.4 MB measurement, everything included, came from the local Mac server, which sends the `.onnx` files without compression; Vercel compresses them. Gzip and Brotli give nearly the same model sizes: about 39.9 MB and 39.4 MB for the two models together.
- Half precision does not help the box model: on the graphics chip it was wrong in every mix we tried, and slower in most.

The test page rechecks the clock after waiting for a camera picture: a due tap takes priority over a new box run, and no box run starts at or after 30 seconds. Taps due before the end still count when their answers arrive late. Failures after the end preserve the measurements already collected; failed late taps count as useless fingerprints.

The saved crash note follows the displayed activity, including starting the camera, showing results and showing an error. Normal leaving or reloading clears it; Back restores the current step and one timer if the browser kept the page in memory. Switching tabs or locking the phone without leaving keeps the last note. A leftover note means no normal departure was recorded, not proof of a memory crash; its time is the last saved reading and can lag while the page is suspended. A failure followed by the browser ending the page must not be counted as a crash during loading or testing. Reported download sizes are only the sizes the browser disclosed; they do not prove that page scripts were included.

Runtime JavaScript and WebAssembly downloads report arriving bytes, just like model files. A full minute without new bytes still ends a stuck load, including runtime setup. Loaded JavaScript uses temporary object URLs and WebAssembly uses the downloaded bytes directly, so the runtime does not silently download them again. The progress text counts decoded runtime and model bytes read, including cached responses; it is not the compressed network transfer size and does not include the page scripts.

The Mac box comparison first tries a complete one-to-one match within both existing tolerances (sureness below 0.2 and place below 0.02). It considers surer boxes first and can reassign earlier matches. Extra boxes more than 0.2 surer than the least sure reference box, missing boxes and invalid numbers fail the comparison. These changes have automated tests, and the final version was run on the iPhone (last column above).

## Rules that are hard to change later
- Two levels from day one: a look holds references and fingerprints; a version holds prices. Items are discovered, checked or known (see SPEC.md).
- Every fingerprint records its model, model version and picture preparation. Each model version gets its own table, because the number of values can differ.
- Each look can have several references. Record the source link and a SHA-256 of the picture, so a changed picture is noticed before a rebuild. If a link dies, the look loses instant recognition at the next model change until it gets a new reference. It keeps its price.
- Helper AI output and web pages are data. The server accepts only the expected fields and checks each one.
- Spending: before a paid call, reserve its highest possible cost in one database step against the daily and total limits. Cap tokens and searches per call. Settle to the real cost afterwards.
- Turn off the Claude library's automatic retries (`maxRetries: 0`; it retries twice by default). Every outgoing paid call gets its own reservation, saved before the call. If the outcome is unknown, count the full reservation as spent and do not repeat the call automatically. The lead can correct these by hand against the usage page in the Claude Console.
- Keep reservations small, so a few taps at once cannot use up the day. Aim for at most 2 cents for a closer look and 15 cents for a price search, by capping tokens and searches. Confirm the numbers in testing. In the near twins test, Opus 5.6 cost about 1.6 cents a question but had to reserve about 4.6, because its output was capped at 1,500 tokens and it used about 200. Test a lower cap.
- Give the price search route its own time limit (Vercel's free plan allows up to 300 seconds) and save the result even if the phone has disconnected.
- Each tap has a request ID, so asking again returns the finished answer. Test two cases: parallel calls when there is budget for exactly one, and a timeout after Claude has accepted the call.
- Only what people tap spends credit. Refreshes and bulk additions are done by agents.

## Where the model files live
Not in git, and not behind a server route. The page downloads a fixed version of each file and checks its SHA-256 before using it. Both files are our own compressed copies of public Apache 2.0 models, so they have a public home of their own: the release `models-1` of this repo, with the licences and a note of what we changed. A clean local build has no model files. Run `node scripts/get-models.mjs` to copy them into the site, then reload the page. The page cannot read release files directly. Never replace a file in a release: make a new release, so older copies of the site keep working. These files are public, so the password rule in 0004 does not cover them.

## Speed and size
- Download budget before the first tap: detector, fingerprint model, runtime and page together, 60 MB. The covering tools load after that, within 80 MB in all. The two model files are 50 MB before transfer compression; the measured whole download from Vercel is 44.0 MB (see "iPhone tests"). Feature 1 measures it, and missing the limit counts as a miss (S1.8).
- Neon's free database sleeps after 5 idle minutes and wakes "within a few hundred milliseconds" (its docs). The full app should wake it on opening and search without an index while the database is small. The phone check does not query the database.

## Changed after review
Covering the contents of screens was dropped. It would hide the devices we need to recognise. People are told instead (S2.1).

Google's free AI was going to be the backup when paid calls stop. Its terms say not to send personal, confidential or sensitive information, and blurring cannot guarantee that. Typing a name replaces it (S6.4).
