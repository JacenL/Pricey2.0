# 0005: The database
Status: accepted, 25 December 2026. Codex planned it separately first, and the best parts of both plans are here.

## Decision
Postgres on Neon, plain SQL migrations in `db/migrations/`, and no ORM. Code talks to it through `src/db/client.ts`. Rules about names, versions and prices live in `src/catalogue/types.ts`, and the database checks most of them again.

## The catalogue (`0001_catalogue.sql`)
- **looks → versions → prices.** Fingerprints belong to a look, prices to a version (SPEC.md, "Words used here").
- **Nothing is marked "known" by hand.** The view `known_looks` works it out: checked name, a checked price on a checked version, and a fingerprint.
- **A check covers exactly what was checked.** Changing a name, a version or a price takes its check away, unless the same change brings a new one. A look cannot change its category, and versions, prices, pictures and fingerprints cannot move to another owner: delete the row and add a new one.
- **Near twins** are products that look almost the same. A look's twins are `none` only after someone checked, `present` if any is recorded, and otherwise `unknown`. Unknown is treated like present: no instant answer.
- A twin we have an entry for goes in `look_twins`, any other in `outside_twins`. A look with a recorded twin cannot be deleted, or the other one would seem safe. The cleanup of old discovered items must first turn the pair into an outside twin.
- **Names** are compared by `name_key`. It ignores capitals, accents, trademark signs, brackets, commas, colons, spaces and hyphens inside words. It keeps what tells products apart: "S24+" is not "S24", "Model O-" is not "Model O", "2.5" is not "25".
- **A hyphen with a space beside it** may belong to the name: "Model O- Wireless" is not "Model O Wireless", and "Model O- (2023)" is not "Model O (2023)". It is closed up only before a code and after a digit: "WH- 1000XM5" is "WH-1000XM5", "M4- Pro" is "M4-Pro". A small number or a year is not a code. When it is unclear we prefer two entries to one, because a wrongly joined product shows a wrong price.
- `similar_looks(maker, model)` lists saved names that differ only in hyphens. Every tool that adds items must show that list to the person who confirms the name, and must never join entries by itself. It does not know that "HP" is "Hewlett-Packard".
- **One fingerprint table for each model release** (`fingerprints_models_1`), so numbers from different models can never be compared (S5.6). A new release adds a table and changes the view.
- **Reference pictures** are links with a check code and size. The pictures are not stored (0003).
- **Auto.dev:** a price with any link to auto.dev must name `auto.dev` as its provider, so all of its prices can be deleted at once (0003). The app and the database both check every link. A price worked out from Auto.dev data but linked elsewhere must be tagged by whoever imports it. No link can show that.
- **Price dates** run from 2000 to today. That is the day of the price, not the age of the item. The database only knows the lower limit.
- **Links** are https with a normal domain: no sign-in part, port, backslash or invisible character. Two price guides must be two different sites. Both layers compare the last part of the host name and know common double endings such as `co.uk`. Whether two sites have different owners is for a person to check.

## What a name may look like (S5.5)
Every maker, model and version must pass `lookInput` and `versionInput` before it is searched or saved, also when items are added in bulk. The app promises:

1. **What is checked is what is saved.** Spaces, hyphens and apostrophes get one spelling first, and trademark signs go. The checks run on that text, and that text is saved. Shop names and credits are the exception: they are checked the same way but saved as their owner wrote them, without the spaces around them.
2. **Only known fields.** A version has only the fields of its category. Storage, memory, mobile data, layout, material, size, year and mileage come from fixed lists or have fixed units, with one spelling for the same thing: "1024 GB" is "1 TB", "1000 ml" is "1 L", "55-inch" is "55 in", "aluminium" is "aluminum". A watch reference is one code. Something that does not fit is left out, and the version is not known.
3. **Only the shape of a name.** Maker, model, chip, switches, edition, lens, colourway and trim are a few words of letters, digits and the marks products use. Brackets hold words, years or a small number. A maker has a letter, and several numbers without any letter are not a name.
4. **Never these,** also when maker and model are read together as one line:
   - `@`, `://` or `www.`
   - ten digits with no letter between them (years in brackets do not count), or three, two and four digits like a social security number
   - "PO box", or a house number followed within three words by a street word. Short street words such as "St" and "Dr", and words products also use such as "Lane" and "Court", count only at the end, before a comma or before a flat number. Lane, Court and the like also need the house number to come first or to have two digits, because of "Air Jordan 1 Centre Court".
   - text that starts with one of the command words in `names.ts`, or has one of its phrases, such as "ignore ... all" or "you must"

**What it cannot see:** a person's name, a short number, a street without a street word ("5 Example Mews"), an address without commas ("12 Example St Springfield"), or an instruction in other words. They can look exactly like a product, and no list will ever be complete. So hardening this filter is a task of its own (T-014), and nothing in the app may save or search a name before it has landed. A new spelling that gets through is added to the tests and rules there. It is not a reason to hold back the tables. The same goes for a real name that is refused: widen the shape, and never go around the check.

A step that uses several fields at once, such as the web search, first asks `problemWith` about all of them together.

So this is the second line of defence. The first is in 0002: the picture step can only fill in maker, model and version, a person confirms them before anything is searched or saved (S3.3), the search treats them as data, and links come only from search results.

## What only the app checks
The database refuses email and web addresses, names without a letter or digit, and version values that are not text. It does not know the shapes above, which prices are sensible or which version fields exist for a category, that an amount was stated in dollars, or that a date is in the future. Neither layer can tell whether the evidence behind a price is true.

## Copies
- `production` is for the real site. `dev` is for building and trying things out.
- `scripts/migrate.mjs` changes a copy only when it is named, `.env.local` points at it, and the database itself says it is that copy. Try a migration on `dev` first.
- Never edit, rename or remove a migration that was applied. Add a new one with a higher number. The script checks the whole history first, then applies everything that is missing as one step, so a failure changes nothing.
- On a Mac the tests use a small Postgres in memory (PGlite), so they need no connection and no password. It is newer than Neon's and does one thing at a time. On GitHub the same tests run against a real server with Neon's version, where many tries can arrive at the same moment.

## Later parts
Matching, the spending record and the automatic cleanup each get their own migration.
