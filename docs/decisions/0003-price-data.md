# 0003: Where prices come from
Status: accepted, 25 December 2026.

## Decision
Build our own database. Agents pre-load it using web search. The app adds items as people find them. Cars use Auto.dev's free listings.

## Why
We found no free, current, general price database.
- eBay's live prices need partner approval, which is not guaranteed. Its sold prices are restricted.
- Amazon Reviews 2023 lists 48 million items, but prices date from when it was collected and we found no licence.
- Best Buy's API reportedly refuses sign-ups from free email addresses. Its terms are not checked yet.

## Auto.dev (terms read 25 December 2026)
- Free plan: 1,000 calls a month, meant for "evaluation, development, and small-scale applications". Showing the data in an app is allowed, with credit.
- Caching is allowed only while subscribed. Afterwards cached and derived data must go, so every such price is tagged with its source.
- Count calls and stop before the limit. Pre-load common cars over several weeks if needed. When the month's calls are used up, saved car prices still show, and other cars go through the normal web search. Do not assume its photos may be used as references.

## What makes a version
| Category | What the price depends on |
| --- | --- |
| Phones, tablets | Storage; mobile data for tablets |
| Laptops | Chip, memory, storage |
| Keyboards | Switches or layout, if sold at different prices |
| Headphones | Usually one version |
| Game consoles | Edition and storage |
| Cameras | Body only or with a lens |
| Watches | Reference number, material |
| Sneakers | Colourway; use the middle price across common adult sizes |
| Cars | Year, trim, mileage band |

A version we have no price for is recorded as missing, never filled in from another version.

## Rules
- Every price has a source link, date, condition and US dollar amount.
- Used prices follow the "typical used price" rule in SPEC.md, everywhere.
- Listing prices are asking prices, and the details say so.
- Reference pictures used to compute fingerprints are not stored or published. Record each link and the picture's SHA-256. Prefer the maker's own pictures and openly licensed ones.
- Respect each site's terms. No scraping of sites that forbid it.
- Source links must be https, come from actual search results and are checked before they are saved or shown. Our server does not open them. If that is ever added, block private addresses, limit redirects and size, and check the file type.
