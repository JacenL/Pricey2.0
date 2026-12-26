# 0005: The database
Status: accepted, 25 December 2026. Codex planned it separately first, and the best parts of both plans are here.

## Decision
Postgres on Neon, plain SQL migrations in `db/migrations/`, and no ORM. Code talks to it through `src/db/client.ts`. Rules about names, versions and prices live in `src/catalogue/types.ts`, and the database checks most of them again.

**Everything that writes goes through the checks in `src/catalogue/types.ts` first.** The checks in the database are a second net, for a mistake in our own code. They are not a wall against someone who types SQL by hand, who could also remove the tables.

## The catalogue (`0001_catalogue.sql`)
- **looks → versions → prices.** Fingerprints belong to a look, prices to a version (SPEC.md, "Words used here").
- **Nothing is marked "known" by hand.** The view `known_looks` works it out: checked name, a checked price on a checked version, and a fingerprint.
- **Facts never change.** An update may only set or clear a check, or give a picture its new address. Everything else is refused, also together with a new check. To correct or refresh something, delete the row and add a new one in the same transaction. What hangs on it goes too, so a check, a price or a fingerprint can never end up on something nobody checked it for. Two versions of this that took checks away after a change both missed a case.
- **When a recorded twin is removed,** the twin check of the looks it belonged to goes too, so they are `unknown` until someone looks again.
- **An outside twin that gets an entry later** counts on both sides. Its maker and model are compared with those of every look, more loosely than names are otherwise: only letters and digits count, not marks, spaces or where the maker ends. One warning too many only means choices instead of one answer.
- **Near twins** are products that look almost the same. A look's twins are `none` only after someone checked, `present` if any is recorded, and otherwise `unknown`. Unknown is treated like present: no instant answer.
- A twin we have an entry for goes in `look_twins`, any other in `outside_twins`. A look with a recorded twin cannot be deleted, or the other one would seem safe. The cleanup of old discovered items must first turn the pair into an outside twin.
- **Names** are compared by `name_key`. It ignores capitals, accents, trademark signs, brackets, commas, colons, apostrophes, spaces and hyphens inside words. It keeps what tells products apart: "S24+" is not "S24", "Model O-" is not "Model O", "2.5" is not "25".
- **Only Latin letters.** Products sold in the US have such a name. Letters of other alphabets can look exactly the same, which would hide a duplicate or a near twin. A few with one plain spelling are read that way: "α7" is "a7", "Ø" is "o". Everything else is refused.
- **A hyphen with a space beside it always belongs to the name.** "Model O- Wireless" is not "Model O Wireless", and "Model O- (2nd generation)" is not "Model O (2nd generation)". A bracket, comma or colon counts as a space, so the same goes for "Model O-(2nd generation)". There is no exception for codes: "WH- 1000XM5" and "WH-(1000XM5)" are not "WH-1000XM5" either, but `similar_looks` shows the one to whoever types the other. We prefer two entries to one, because a wrongly joined product shows a wrong price, and two entries of one product only show choices.
- `similar_looks(maker, model)` lists saved names that differ only in hyphens. Every tool that adds items must show that list to the person who confirms the name, and must never join entries by itself. It does not know that "HP" is "Hewlett-Packard".
- **One fingerprint table for each model release** (`fingerprints_models_1`), so numbers from different models can never be compared (S5.6). A new release adds a table and changes the view. The models give fingerprints of any length, and the database keeps only length 1: everything that saves or searches one goes through `storedFingerprint`, which refuses what `fingerprintWorks` refuses on the phone.
- **Values read the same everywhere.** `parsers` in `src/db/client.ts` turns IDs and counts into numbers, and days and exact decimals into text, alone or in a list, for Neon and for the tests' database. A number too large to read exactly is an error. A test compares both for every kind of value in our tables, and fails when a table gets a new kind.
- **Reference pictures** are links with a check code and size. The pictures are not stored (0003).
- **Auto.dev:** a price with any link to auto.dev must name `auto.dev` as its provider, so all of its prices can be deleted at once (0003). The app and the database both check every link. A price worked out from Auto.dev data but linked elsewhere must be tagged by whoever imports it. No link can show that.
- **Price dates** run from 2000 to today. That is the day of the price, not the age of the item. The database only knows the lower limit.
- **Links** are https with a normal domain: no sign-in part, port, backslash or invisible character, and no domain in letters of other alphabets ("xn--"), which can imitate another site. Two price guides must be two different sites. Both layers compare the last part of the host name, with one short list of double endings such as `co.uk`. An ending that is not in the list counts as one site, so a price is refused rather than wrongly accepted. Whether two sites have different owners is for a person to check.

## What a name may look like (S5.5)
**This part belongs to T-014.** Six reviews each found new spellings that get through, so the list below is where that task starts, not yet a promise. Nothing in the app may save or search a name before T-014 has landed. A spelling that gets through is no reason to hold back the tables.

Every maker, model and version must pass `lookInput` and `versionInput` before it is searched or saved, also when items are added in bulk. The app aims for this:

1. **What is checked is what is saved.** Spaces, hyphens and apostrophes get one spelling first, and trademark signs go. The checks run on that text, and that text is saved. Shop names and credits are the exception: they are checked the same way but saved as their owner wrote them, without the spaces around them.
2. **Only known fields.** A version has only the fields of its category. Storage, memory, mobile data, layout, material, size, year and mileage come from fixed lists or have fixed units, with one spelling for the same thing (metric and US sizes stay apart, and nothing is rounded): "1024 GB" is "1 TB", "1000 ml" is "1 L", "55-inch" is "55 in", "aluminium" is "aluminum". A watch reference is one code. Something that does not fit is left out, and the version is not known.
3. **Only the shape of a name.** Maker, model, chip, switches, edition, lens, colourway and trim are a few words of letters, digits and the marks products use. Brackets hold words, years or a small number. A maker has a letter, and several numbers without any letter are not a name.
4. **Never these,** also when maker and model are read together as one line:
   - `@`, `://` or `www.`
   - ten digits with no letter between them (years in brackets do not count), or three, two and four digits like a social security number
   - "PO box", or a house number followed within three words by a street word. Short street words such as "St" and "Dr", and words products also use such as "Lane" and "Court", count only at the end, before a comma or before a flat number. Lane, Court and the like also need the house number to come first or to have two digits, because of "Air Jordan 1 Centre Court".
   - text that starts with one of the command words in `names.ts`, or has one of its phrases, such as "ignore ... all" or "you must"

**What it cannot see:** a person's name, a short number, a street without a street word ("5 Example Mews"), an address without commas ("12 Example St Springfield"), or an instruction in other words. They can look exactly like a product, and no list will ever be complete. When a real name is refused, widen the shape, and never go around the check.

A step that uses several fields at once, such as the web search, first asks `problemWith` about all of them together.

So this is the second line of defence. The first is in 0002: the picture step can only fill in maker, model and version, a person confirms them before anything is searched or saved (S3.3), the search treats them as data, and links come only from search results.

## What only the app checks
The database refuses email and web addresses, names without a letter or digit, and version values that are not text. It does not know the shapes above, which prices are sensible or which version fields exist for a category, that an amount was stated in dollars, or that a date is in the future. Neither layer can tell whether the evidence behind a price is true.

## Copies
- `production` is for the real site. `dev` is for building and trying things out.
- `scripts/migrate.mjs` changes a copy only when it is named, and the database behind the address in `.env.local` says it is that copy. Which copy has which name is written in `src/db/copy.ts`, not in a settings file. Production is not in that list until the first release, so no script can change it before. Try a migration on `dev` first.
- Never edit, rename or remove a migration that was applied. Add a new one with a higher number. The script checks the whole history first, then applies everything that is missing as one step, so a failure changes nothing.
- On a Mac the tests use a small Postgres in memory (PGlite), so they need no connection and no password. It is newer than Neon's and does one thing at a time. On GitHub the same tests run against a real server with Neon's version, where many tries can arrive at the same moment.

## Later parts
Matching, the spending record and the automatic cleanup each get their own migration.
