# Pricey 2.0
For curious people with a moment to spare: point your phone at things, tap the box around one, and see what it is and what it costs today.

Status: approved by the owner on 25 December 2026. Agents may not change the scenarios. The owner changed S6.4 later that day, because of near twins (docs/decisions/0002). The same evening the owner replaced the last sentence of S1.7: covering met both 95% goals in tuning but also covered part of 22% of items with no face or plate, so the app shows the covered picture and asks, and the limit of 5% is gone.

## Not building in version 1
- Guess-the-price game, a collection of past finds, battles with friends
- An iPhone app or anything that needs LiDAR (unless feature 1 shows the website is too slow)
- User accounts, scan history, saved photos
- Prices for people, pets, houses or land
- Certifying that something is genuine
- Buying, selling or affiliate links
- Prices outside the US or in other currencies
- Automatic pricing without a tap
- Any use by a driver. It is for passengers.

## Words used here
- **Look**: everything that looks the same from outside, such as "iPhone 17 Pro". Fingerprints belong to a look.
- **Version**: one exact kind within a look, such as a storage size, or a car's year, trim and mileage band. Prices belong to a version. The version can be "not known". What sets versions apart in each category is listed in docs/decisions/0003.
- **Discovered item**: found during use. It has a name and perhaps a price, but nobody has confirmed it.
- **Checked item**: an agent or the owner confirmed its name, version and price.
- **Known item**: a look that has been checked, has at least one checked price, and has usable fingerprints made from reference pictures. Only known items can be recognised instantly.
- **Fingerprint**: a short list of numbers the phone computes from a picture, used to find the same item in the database. It is not a picture.
- **Helper AI**: a paid AI service (Claude) that looks at a picture when fingerprints are not enough.
- **Clear photo**: one main item, in focus, normal light, filling at least a quarter of the frame.

## Features, in build order

### 1. Proof on a real phone
Why it matters: speed and recognition in a phone browser are the biggest unknowns. If they fail, everything else changes. This is a plain page with no design, and no paid AI is used in it.

The test database holds at least 1,000 different looks with reference pictures (prices can come later), covering every category in S5.1. Openly licensed photos fill in for categories the owner has nothing from, and results are shown per category. The test has four groups: about 30 of the owner's items seen from new angles; lookalikes (at least 20 pairs, such as two black keyboards); at least 40 things that are not in the database, at least half of them near misses such as a headphone model we do not have; and things that must be refused (people, pets, documents, mail, bank cards, empty backgrounds), including in chosen photos and in people's hands. Documents, mail and cards are made up for the test, never real ones. A stand-in for Claude checks every picture the page tries to send, in memory, and keeps only the result.
- S1.1 When the owner opens the test page on an iPhone 17 in Safari and allows the camera, boxes appear around things in view and move with them, updating at least 10 times a second (median over 30 seconds).
- S1.2 When the owner taps a known item in a clear view, the answer appears within 0.5 seconds (median) and 1 second (95% of taps), on Wi-Fi, after the first load and with the database awake. The first tap after a long quiet spell is reported separately.
- S1.3 When known items are tapped, at least 80% get one answer, and at least 95% of those answers are right.
- S1.4 When something outside the database is tapped, the app says "not sure" at least 90% of the time instead of naming a wrong item.
- S1.5 When a person, a pet or an empty background is tapped, no name or price is shown and the stand-in receives nothing. In at least 30 taps on documents, mail and bank cards, nothing is ever sent without asking first. Pictures sent after the tester agreed are counted and reported separately.
- S1.6 When the test ends, the page shows box updates per second, tap times (awake and first-after-quiet), download size, and right, wrong and "not sure" counts with their margin of error for each group.
- S1.7 When pictures with faces or license plates big enough to recognise reach the stand-in, at least 95% of the faces and, counted separately, at least 95% of the plates are covered. This is measured on the pictures actually sent, with at least 50 of each, including turned and chosen photos. When the tools cover anything, the app shows the person that exact picture before it is sent, and they can send it, try another angle or type the name. When nothing is covered, the picture goes without asking, except where S2.3 asks anyway. How often the tools cover something on items with no face or plate is reported, with no target.
- S1.8 When any of S1.1 to S1.5 or S1.7 is missed, or the download limits are, after reasonable tuning, building stops and the owner gets the numbers and a recommendation, such as asking before every picture is sent, relying more on the helper AI, or switching to an iPhone app. This test is a go or no-go check. The final accuracy numbers come later.

### 2. Camera and boxes
Why it matters: this is the first thing people see, and it has to feel effortless.
- S2.1 When someone opens the site for the first time, it says in one short screen what the camera is for, that it is for passengers and not drivers, and that a picture of the tapped item, including anything on its screen, may be sent to Claude when the phone is not sure. Only then does it ask for the camera.
- S2.2 When things are in view, hand-drawn-style outlines appear around up to six of them and follow them.
- S2.3 When someone taps a spot that has no box, the app outlines the item it finds there and treats it as tapped. If it cannot tell which item was meant, it asks them to move closer, and nothing is matched or sent. If it cannot tell what kind of thing it is, no picture is sent until it has shown the person that exact picture and they agree.
- S2.4 When nothing can be boxed for three seconds, a short hint suggests pointing at one thing.
- S2.5 When the camera is refused or missing, the app explains how to turn it on and offers to choose a photo instead. A chosen photo works like a frozen camera frame.
- S2.6 When a person or pet is in view, they get no box, and tapping them gives no name or price and sends nothing. Something they hold or wear can still be tapped. Documents, mail and bank cards get no box when the phone recognises them as such. It will not always, which is why it asks first about anything it is unsure of (S2.3). This applies to chosen photos too.

### 3. Tap for the price
Why it matters: this is the one job the app must do well.
- S3.1 When someone taps a known item that is recognised with confidence, the picture freezes and the name and price appear within 0.5 seconds (median) and 1 second (95%) on Wi-Fi or 5G, with the database awake. Opening the page wakes it. No picture leaves the phone.
- S3.2 When the phone is not sure, the tag says it is taking a closer look and shows an answer within 3 seconds (median). It shows no guess in the meantime.
- S3.3 When the item is identified but nobody has looked it up before, the tag shows the name and one button to find its price. Nothing is searched or saved until the person taps it. The price then appears within 15 seconds (median). After 30 seconds the app says it is still looking, and the answer is saved even if the person has left. If the name is wrong, they can pick another match or type it.
- S3.4 When a discovered item is tapped again by anyone, the saved name and price are reused with a "not checked yet" note, and the price is not searched for again. It may still take a closer look (S3.2) to recognise it. S3.1 applies once it is a known item, which needs a check and a reference picture found by an agent.
- S3.5 When confidence is too low for one answer, the app shows up to three possibilities or asks for another angle. It never shows a single confident answer.
- S3.6 When versions that look the same have different prices, the tag shows the whole range, however wide, says what it depends on (such as storage, or a car's year and mileage), and picking the exact version narrows it. The app never guesses a version it cannot see. When we have prices for only some versions, the tag says which version the price is for, and the person can say theirs is different.
- S3.7 When there is no price from the maker or a normal retailer, and not enough evidence for a used price, the app shows the name and says it could not find a price. That result is saved for 30 days, so nobody pays for the same search again.
- S3.8 When there is no connection or a lookup fails, the app says so, keeps the frozen picture and offers to try again. Trying again never pays twice for the same finished lookup.
- S3.9 When a picture has to be sent to a helper AI, only the tapped item's crop is sent, with every face and license plate the phone finds covered first. If the covering tools have not loaded or stop working, nothing is sent and the app says so.

The price on the box is what one costs today: the new price if it is still sold new, otherwise the typical used price.
- **Still sold new** means in stock at the maker or a normal retailer. Sealed old stock from resellers does not count.
- **Typical used price** is the middle half of current listings for comparable working items. It needs at least five listings from different sellers, on one site or several, or two independent price guides within 20% of each other. Repeated, broken and parts-only listings are left out. The same rule applies to cars, live lookups, bulk additions and accuracy checks.

### 4. Details and corrections
Why it matters: people want to know more, and corrections make the app more accurate.
- S4.1 When someone taps the price, they see the full name, the new and used prices we have, the date each was checked and a link to where it came from, with any credit the source requires.
- S4.2 When only a new or only a used price is known, the other is left out, not guessed.
- S4.3 When a price is more than 30 days old, it is still shown at once, marked with its age, and put on a list for agents to refresh without using app credits. After 180 days it is shown only as "last known price".
- S4.4 When the helper AI sees a specific sign of a copy, such as a misspelled brand or a wrong logo, the details name that sign and say it does not match the original. This happens only when a picture goes to the helper AI. An item recognised instantly on the phone is not checked. The app never says an item is genuine, and never calls it a fake outright. Among the items confirmed genuine in the final photo set, no more than one may get this note. How many of at least 10 known copies in the practice set get the note is reported, with no target.
- S4.5 When someone taps "Not right?", they see up to three other matches and "None of these". Choosing one shows its price straight away on their phone.
- S4.6 When a correction is sent, the shared database does not change until it has been checked.

### 5. The price database
Why it matters: every known item is instant and free, so a bigger database makes the app faster, cheaper and more accurate.
- S5.1 When version 1 is handed over, the database holds at least 1,000 known items (different looks, not versions of the same one), with at least 50 in each of these: phones, laptops, tablets, keyboards, headphones, game consoles, cameras, watches, sneakers and cars. If a category does not have 50 worth adding, the owner is told and decides.
- S5.2 When any price is stored, it has an https source link, a date, a condition (new or used) and an amount stated in US dollars that is sensible for its category. Prices without these are rejected or held for checking.
- S5.3 When a new item is looked up during use, it is saved as discovered, with its sources. It cannot become a confident match for anyone until it is a known item.
- S5.4 When agents add items in bulk, the same rules apply and a report lists what was added and rejected.
- S5.5 When a picture or web page contains text that reads like instructions, or private text such as an email on a laptop screen, none of it reaches a web search or the database. Only a maker, model and version (or "version not known") pass from the picture step to the search step, only after the person has seen and confirmed them (S3.3), and anything that looks like an email, address, phone number or other personal detail is rejected. Source links come only from the search results.
- S5.6 When the recognition model changes, old and new fingerprints are never compared with each other. Checked items are rebuilt from reference links whose picture is unchanged. The rest are listed for new references, and keep their name and price.

### 6. Private door and spending limits
Why it matters: the repo is public, the site address is easy to find, and paid lookups cost real money.
- S6.1 When someone without the shared password opens the site or calls its server directly, they get only the password page or a refusal. Changing the password signs everyone out, including on older copies of the site that the host keeps.
- S6.2 When a wrong password is tried 10 times within 15 minutes from one address, further tries from it are refused for 15 minutes. Many wrong tries from many addresses slow everyone's tries down, but people already signed in are not affected.
- S6.3 When a paid call would take spending past the daily or total limit, it is refused before it is made, even when several people tap at the same moment.
- S6.4 When paid calls are paused or the credits are gone, an item with a near twin shows up to three choices instead of one answer. All other known items still get one answer when the phone is sure enough. For anything else, the app says so and lets the person type a name to search the database. A name that is not found is queued once for an agent to add, with a daily limit for each phone and for everyone together.
- S6.5 When someone reads corrections, typed names or spending, they need direct access to the database. The site has no admin page.

## Accuracy
Two separate sets of photos. The **practice set** is for building, tuning and choosing models. The **final set** is chosen and locked before any model is picked, and is used only to report results. It has at least 200 clear photos: at least 160 of known items, 16 or more from each category in S5.1, and at least 40 of things outside the database. About 30 come from the owner and the rest are openly licensed. The right answers are locked with the photos: maker and model for all of them, the exact version (and mileage band for cars) for every photo used to score prices, and at least 30 items confirmed genuine for S4.4. Where the version is not known for certain, the photo is not used to score prices, but at least 100 photos must be usable for that. No final photo, or near copy of one, may be a reference picture. The database is frozen during the test.

The test runs twice: with paid AI on, and with it off, because the credits will run out one day. With it on, things outside the database count too: a right name is right, a wrong one is wrong, and the tester confirms right names so the price search runs.
- Right: when the app gives one answer, maker and model are right at least 95% of the time, in both runs.
- Answers: it gives one answer for at least 80% of photos of known items, with paid AI off.
- Price found: at least 85% of correctly named items get a price, with paid AI on.
- Price right: a separate reviewer collects current US listings by the same rule and takes the middle price. For at least 90% of the prices shown, it falls inside the range, and the top of the range is no more than 1.5 times the bottom. The exact version is chosen first where S3.6 asks for it, and for cars the year and mileage band.
- Reports give counts, and separate lines for missed boxes, "not sure" answers, missing prices and timeouts. Each result has its own margin of error, worked out from how many photos it is based on. Expect roughly 4 to 6 points either way overall. Results for a single category are only a rough guide.

## Look and feel
Cozy, cute and sleek, and clearly made with care. The camera screen is as calm as Apple Weather. The charm is in one place: a small paper price-tag character and the moment the price is revealed. Outlines look drawn by hand. No rounded-rectangle cards, no stock gradients. Easy to use on the first try, with one hand. The owner sees sketches before screens are built.

## Data
| What | Who can see it | Kept | Deleted |
| --- | --- | --- | --- |
| Items, versions, prices, sources | Anyone with the password | Until replaced | By the lead |
| Discovered items nobody has checked | Anyone with the password | 180 days, or until checked | Automatically |
| Car prices from Auto.dev | Anyone with the password | While we use their service | All at once if we stop |
| Fingerprints of items, with model version, reference link and a check code for the picture | Server only | With the item | With the item |
| Names people typed in S6.4 | The lead | 90 days | Automatically |
| Corrections | The lead | 90 days after checking | Automatically |
| Spending record: time, service, cost | The lead | 1 year | Automatically |
| Password attempts: address and count | The lead | 1 day | Automatically |
| The answer of a paid lookup, encrypted, so asking again does not pay twice | Only the phone that asked | 1 day | Automatically |
| Photos people take or choose in the app | Nobody. We never store them, on the server or in logs | - | - |
| Test photos | The owner and the lead, only on the owner's Mac, in a folder git ignores | Until the owner says | By the owner |

"Automatically" means a cleanup that runs at least once on every day the app is used.

A picture sent to a helper AI is handled under that company's terms. Anthropic does not train on API images by default, but may keep them for up to 30 days. Faces and plates are covered, but no tool finds every one, and anything showing on the item's own screen goes with the picture. Covering screens would hide the laptops and phones we need to recognise.

## Limits
- Devices: built for iPhone 17 on iOS 26 or later. Works on other recent iPhones and Android phones, possibly slower.
- Download, counting everything sent to the phone: at most 60 MB before the first tap works, with progress shown, and 80 MB in all once the covering tools have loaded. Later visits start in under 3 seconds on Wi-Fi. Safari may delete the saved files after 7 days without a visit, and then they download again. Adding the site to the Home Screen avoids that.
- Accessibility: works with VoiceOver, text at normal contrast, touch areas of at least 44 points, and calmer motion when the phone asks for it.
- Privacy: adults only, by invitation.
- Monthly cost: $0. Hosting and the database use free plans, which pause instead of charging.
- Paid AI: a fixed amount of credit that is already paid for, and nothing after it. It has a total limit and a daily limit, both set on the server and kept out of this repo (the day resets at midnight UTC). The app must stay useful at zero spend.

## Stack
Detail in docs/decisions/.
- TypeScript, Next.js and pnpm: one language for the page and the server, and Vercel hosts it free.
- Boxes and fingerprints run in the browser (WebGPU, with a slower fallback): free, fast and private.
- Neon Postgres with vector search: free, and matches a fingerprint against a large database without AI.
- Claude for unsure items and first-time prices, called only from the server.
- Vitest and Playwright for tests.
