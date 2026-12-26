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

Before search or storage, including bulk additions, validate maker and model with `lookInput` and the version with `versionInput`. A step that combines fields must also run `problemWith` on them together in the order used. It joins them with spaces. A photo description can be screened as one line with `label(200, 40)`. Passing that check does not make the line a catalogue field or authorize a search.

### What the checks guarantee

- **One spelling.** Free-text name fields drop ™, ® and ©, normalize with NFKC, standardize common dashes, curly apostrophes and spacing, and return the checked spelling. Shop names and credits keep their trimmed spelling. For detection only, the app also decomposes letters, drops combining marks, lowercases and treats ideographic full stops as dots.
- **Shape and limits.** Maker, model, chip, switches, edition, lens, colourway and trim use the catalogue alphabet and word shapes in `names.ts`. A maker needs a letter. A numeric model must be a single non-space token after removing parenthesized years. The limits after tidying are 60 characters and 8 space-separated words for a maker, 120 and 16 for a model, and 200 and 40 for the photo line. Versions have only their category's fields. Measurements have fixed units, other choices such as material and layout come from lists, and a watch reference is one code.
- **Contact markers.** The detection spelling cannot contain `@`, `://` or `www.`. The check also refuses the separate words http, https, ftp and www. It checks dotted hosts, four dotted number groups and spoken forms such as “dot org” and “example com slash shop”. A dot and space after one or two letters can be an abbreviation (“ID. Buzz”). Listed domain endings such as “. org” still trigger the check.
- **Numbers.** The filter counts decimal digits across any number of non-letter separators, including across fields. It first counts English digit words, “oh” and runs of O without adjacent ASCII letters as digits. Seven or more digits in one run are refused with these exceptions.
  - A whole field matching one of the three dotted `watchCode` formats counts as the word “reference”.
  - A whole run of the form `9dd-dddddd` can be a peripheral part number (each `d` is a digit).
  - A whole run may be two years joined by a hyphen, four digits and a parenthesized year, or one to four digits and a parenthesized year range optionally followed by a one-digit decimal such as 2.5. Years run from 1800 through 2099. A parenthesized code with letters, one to six digits, a comma and a year also fits (“W463, 2019” in brackets).
  - After a letter, optionally separated by a space, a run may contain a series number (one to six digits), a screen size, a size of 10 to 18 followed by a four-digit model number, or a series number and screen size in that order, then a parenthesized year. The size has one or two digits and may have one or two decimal places. The series and size may be separated by a space or hyphen. A following capacity of one to four digits in MB, GB or TB can share that run. An inch unit can end a series and size before the year. A detached three-digit number and two-digit size before a parenthesized year are still refused. Thus `x360 14 (2024)` and `XPS 15 9530 (2023)` pass while `000 12 (2020)`, `000 12 3456` and `(212) 555-0142` are refused.
- **Word checks.** Punctuation separates words. The filter blocks PO box forms, a street word after a street name and before a house number (unless “drive” precedes a GB/TB capacity), and a house number (digits with at most one trailing ASCII letter) followed by one to three words and a listed street suffix, even before a town without a comma. “Drive” after a number followed by GB or TB and “Court” after a noninitial single digit followed by “Centre” are exceptions. It also checks for listed personal labels (including `pass phrase`, `2FA`/`MFA`/`OTP`/`TOTP`/`auth` codes, `code` followed by 4 to 8 digits, and owner notes such as `property of` or `if found`) and directives anywhere in the line, including after a product name. Ambiguous verbs such as “find” need context. A role or command word immediately before a colon can itself mark a directive.
- **Personal context.** The filter checks for payment brands with digits, labelled identifiers such as employee numbers and license plates, greetings followed by a word, and order and delivery notices. A possessive ending in apostrophe-s followed by a listed device word with up to two intervening modifiers is refused, except for the job and common-noun possessives `Pilot's`, `Diver's`, `Driver's`, `Captain's`, `Men's`, `Women's` and `Kid's`. That keeps “Kim’s phone” out while allowing “Levi’s 501” and “Pilot's Watch Mark XX”. The exact spellings, word lists and exceptions are in `names.ts`.

### Limits

These are spelling checks. A person's name, an unlabelled short number, digits in a product-code or year format, an unlisted street ending, a disguised domain, letters interleaved with digits, a word split between fields, or a paraphrased instruction can pass. Private numbers shaped like a dated series or a part number can pass. Real products with long numeric codes, domain-like names, possessive titles or command words can be refused. The [results file](../../src/catalogue/names.results.md) records the benchmark outcomes. The rates do not guarantee recognition of new spellings.

Street names of four or more words get through, and a shop may be named after its domain.

On 100 private texts written by someone else, about 9 of 10 were refused, so the filter is the second line of defence, never the only one.

The picture step still limits the fields it can fill, a person confirms before search or storage (S3.3), and search treats names as data and takes links only from results (0002).

## What only the app checks
The database checks for the literal markers `@`, `://` and `www.` after NFKC normalization. It also refuses names without a letter or digit and version values that are not text. It does not know the shapes above, which prices are sensible or which version fields exist for a category, that an amount was stated in dollars, or that a date is in the future. Neither layer can tell whether the evidence behind a price is true.

## Copies
- `production` is for the real site. `dev` is for building and trying things out.
- `scripts/migrate.mjs` changes a copy only when it is named, and the database behind the address in `.env.local` says it is that copy. Which copy has which name is written in `src/db/copy.ts`, not in a settings file. Production is not in that list until the first release, so no script can change it before. Try a migration on `dev` first.
- Never edit, rename or remove a migration that was applied. Add a new one with a higher number. The script checks the whole history first, then applies everything that is missing as one step, so a failure changes nothing.
- On a Mac the tests use a small Postgres in memory (PGlite), so they need no connection and no password. It is newer than Neon's and does one thing at a time. On GitHub the same tests run against a real server with Neon's version, where many tries can arrive at the same moment.

## Later parts
Matching, the spending record and the automatic cleanup each get their own migration.
