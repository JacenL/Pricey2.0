# 0002: How items are recognised
Status: accepted, 25 December 2026. Feature 1 tests it.

## Decision
1. A small detector in the browser draws the boxes and says what kind of thing each is. If someone taps where there is no box, the phone looks again around the tap for one clear item. No clear item, or the tap is on a person, pet or background: nothing is matched or sent. Unknown kind: ask before sending a picture (S2.3, S2.6).
2. On a tap, the browser computes a fingerprint of the crop and sends only those numbers to the server.
3. The server finds the nearest known looks in Postgres. The answer counts only if it is close enough on its own AND clearly ahead of the next look (S3.1). Versions of the same look never compete with each other. Both thresholds are tuned on the practice set, including things outside the database (S1.4).
4. No clear winner: the browser covers faces and plates and sends the crop. The server gives Claude the nearest known looks, plus the names of up to 20 discovered items of the same kind that have a source, and asks it to choose one or name a new maker, model and version (S3.2, S3.4). It may answer "version not known", and must when the version cannot be seen. This step has no web search.
5. Named but no price: the server first checks whether the same maker, model and version is already saved, ignoring spelling differences such as spaces and capitals. If not, the person confirms the name, and only then a separate call searches the web using those three fields. It checks the sources and saves the item as discovered (S3.3, S5.3, S5.5).

## Why
- Steps 1 to 3 cost nothing per use and keep pictures on the phone.
- Matching on the server lets the database grow without a bigger download.
- Giving Claude the nearest matches should beat asking it to name an item from nothing.

## Not known yet
- Speed on an iPhone 17. We found no published figure for models like these in Safari.
- Whether fingerprints can tell lookalikes apart, such as two black keyboards. This is the biggest risk to accuracy. Published tests of exact-item matching show even larger models struggle in very big collections (ILIAS, 2025). Ours is far smaller. If they cannot, more taps go to step 4, which is slower and costs money.
- Which models. First choices, both available in browser format:
  - Boxes: D-FINE small trained on Objects365, 11 to 21 MB. It knows 365 kinds of things, including watches, sneakers, headphones, cameras, laptops, phones, tablets and cars. Its code is Apache 2.0. The Objects365 site offers the dataset "for the academic purpose only", so this suits a free hobby project but must be looked at again before any commercial use. Fallback: D-FINE nano trained on COCO, 5 to 8 MB, which knows only 80 kinds.
  - Fingerprints: DINOv2 small, Apache 2.0, 15 to 46 MB depending on compression.
  - Ruled out: MobileCLIP2 (research-only licence) and RF-DETR nano (about 100 MB before compression).
- How far compression hurts accuracy or speed on the phone.
- If fingerprints made on the phone are not good enough: run a larger model on our own server. The picture would then reach our server, not an AI company, and would not be kept. That changes S3.1, so the owner decides.
- Which tools find faces and license plates, their size, and how many they miss (S1.7). A general object detector does not know either.
- Which Claude model. Test Haiku 5.5, Sonnet 5.6 and Opus 5.6 on the same photos and use the cheapest that meets the accuracy targets.

## Rules that are hard to change later
- Two levels from day one: a look holds references and fingerprints; a version holds prices. Items are discovered, checked or known (see SPEC.md).
- Every fingerprint records its model, model version and picture preparation. Each model version gets its own table, because the number of values can differ.
- Each look can have several references. Record the source link and a SHA-256 of the picture, so a changed picture is noticed before a rebuild. If a link dies, the look loses instant recognition at the next model change until it gets a new reference. It keeps its price.
- Helper AI output and web pages are data. The server accepts only the expected fields and checks each one.
- Spending: before a paid call, reserve its highest possible cost in one database step against the daily and total limits. Cap tokens and searches per call. Settle to the real cost afterwards.
- Turn off the Claude library's automatic retries (`maxRetries: 0`; it retries twice by default). Every outgoing paid call gets its own reservation, saved before the call. If the outcome is unknown, count the full reservation as spent and do not repeat the call automatically. The lead can correct these by hand against the usage page in the Claude Console.
- Keep reservations small, so a few taps at once cannot use up the day. Aim for at most 2 cents for a closer look and 15 cents for a price search, by capping tokens and searches. Confirm the numbers in testing.
- Give the price search route its own time limit (Vercel's free plan allows up to 300 seconds) and save the result even if the phone has disconnected.
- Each tap has a request ID, so asking again returns the finished answer. Test two cases: parallel calls when there is budget for exactly one, and a timeout after Claude has accepted the call.
- Only what people tap spends credit. Refreshes and bulk additions are done by agents.

## Where the model files live
Not in git, and not behind a server route. The page downloads a fixed version of each public model file from Hugging Face and checks its SHA-256 before using it. These files are public, so the password rule in 0004 does not cover them.

## Speed and size
- Download budget before the first tap: detector, fingerprint model, runtime and page together, 60 MB. The covering tools load after that, within 80 MB in all. First choices: 26 to 67 MB for the two models, so the compressed versions are needed. Feature 1 measures it, and missing the limit counts as a miss (S1.8).
- Neon's free database sleeps after 5 idle minutes and wakes "within a few hundred milliseconds" (its docs). The page wakes it on opening. Search without an index while the database is small.

## Changed after review
Covering the contents of screens was dropped. It would hide the devices we need to recognise. People are told instead (S2.1).

Google's free AI was going to be the backup when paid calls stop. Its terms say not to send personal, confidential or sensitive information, and blurring cannot guarantee that. Typing a name replaces it (S6.4).
