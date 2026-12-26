# 0005: The database
Status: accepted, 25 December 2026. Codex planned it separately first, and the best parts of both plans are here.

## Decision
Postgres on Neon, plain SQL migrations in `db/migrations/`, and no ORM. Code talks to it through `src/db/client.ts`. Rules about names, versions and prices live in `src/catalogue/types.ts`, and the database checks most of them again.

## The catalogue (`0001_catalogue.sql`)
- **looks → versions → prices.** Fingerprints belong to a look, prices to a version (SPEC.md, "Words used here").
- **Nothing is marked "known" by hand.** The view `known_looks` works it out: checked name, a checked price on a checked version, and a fingerprint.
- **Near twins** are products that look almost the same. A look's twins are `none` only after someone checked, `present` if any is recorded, and otherwise `unknown`. Unknown is treated like present: no instant answer.
- A twin we have an entry for goes in `look_twins`, any other in `outside_twins`. A look with a recorded twin cannot be deleted, or the other one would seem safe. The cleanup of old discovered items must first turn the pair into an outside twin.
- **Names** are compared by a key that ignores capitals, accents, spaces, brackets and hyphens inside words, but keeps what tells products apart: "S24+" is not "S24", and "Model O-" is not "Model O".
- **One fingerprint table for each model release** (`fingerprints_models_1`), so numbers from different models can never be compared (S5.6). A new release adds a table and changes the view.
- **Reference pictures** are links with a check code and size. The pictures are not stored (0003).
- Each price names its provider, so all of Auto.dev's can be deleted at once (0003).

## What only the app checks
Every name, version and price must pass `lookInput`, `versionInput` and `priceInput` before it is saved. The database checks again what it can, but it does not know:
- which prices are sensible and which version fields exist for a category, that an amount was stated in dollars, or that a date is not in the future
- whether two price guides are really two different sites
- phone numbers, street addresses, invisible characters and sentences that read like instructions. In names it refuses only email and web addresses.

**These filters catch the obvious cases of S5.5, not all of them.** No list of words can recognise a person's name or every instruction. The real protection is in the paid steps (0002): the picture step can only fill in maker, model and version, a person confirms them (S3.3), the search step treats them as data, and links come only from search results.

Two spellings such as "HP" and "Hewlett-Packard" stay two names. Whoever adds items checks for that.

## Copies
- `production` is for the real site. `dev` is for building and trying things out.
- `scripts/migrate.mjs` changes a copy only when it is named, `.env.local` points at it, and the database itself says it is that copy. Try a migration on `dev` first.
- Never edit, rename or remove a migration that was applied. The script refuses to run then. Add a new one.
- On a Mac the tests use a small Postgres in memory (PGlite), so they need no connection and no password. It is newer than Neon's and does one thing at a time. On GitHub the same tests run against a real server with Neon's version, where many tries can arrive at the same moment.

## Later parts
Matching, the spending record and the automatic cleanup each get their own migration.
