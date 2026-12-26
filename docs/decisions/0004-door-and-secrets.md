# 0004: The private door
Status: accepted, 25 December 2026.

## Decision
One shared password, checked by our own server. Vercel's own password protection costs $20 a month, so we do not use it.

## Rules
- Every page and every server route except the password page checks the session. Test each route without one.
- Compare passwords in constant time. Store only a slow hash.
- The session cookie is signed, HttpOnly, Secure and SameSite=Lax, and carries a key version.
- Keep the password hash and the current key version in Postgres, and check the version on every request. Vercel keeps older copies of the site running with their old settings, so a password kept only in its settings would still work there. Test a password change against an older copy.
- The phone check page answers "not found" on the main address. It works on the protected ones.
- Turn on Vercel's free protection for every address except the main one. Preview copies get no real keys and no real database.
- Routes that change something or spend credit accept only POST from our own origin.
- Count wrong tries in Postgres, because server memory is not shared between requests. Use the address header Vercel sets itself, never one the visitor can send.
- Phones on one mobile network can share an address. That is why the block lasts only 15 minutes and does not touch people already signed in.
- Limit paid lookups and queued names per session as well as overall. A session is a phone, not a person: clearing cookies starts a new one, so the overall limit is the real one.
- Limit picture size and type. Never log request contents on the picture route.
- No admin page. The lead reads corrections, typed names and spending straight from the database.
- Keys live in `.env.local` on the Mac and in Vercel's secret store. Never in the repo, chat or browser code.

## How it is built
- `src/proxy.ts` runs before every address except the compiled page code. Only the password page and its form are open, so anything new is closed unless someone adds it there. On protected preview copies (`VERCEL_ENV` is `preview`), `/phone-check`, `/models/` and `/runtime/` also open without a key or database.
- Pages are checked there, database included. A server route checks the database itself through `withDoor`, or in its own query when every millisecond counts. A test calls every route with no session and with an old one.
- The key version is a random ID in the `door` table. `scripts/set-password.mjs` saves a new password hash with a new version, which signs everyone out.
- The cookie lasts 180 days. `SESSION_KEY` signs it: 32 random bytes, different for each place the site runs.
- A try is reserved as "being compared" before the password is checked, then marked wrong or removed by `finish_password_try` before the visitor learns the answer. Only wrong tries count toward the 10-in-15-minute block. When wrong tries plus those being compared reach 10, new tries wait and retry after 0.25, 0.5, 1 and 2 seconds before giving up; leftover tries older than 40 seconds are removed.
- Tries older than one day are removed on every `begin_password_try` and on every `check_session`, skipping locked rows so requests never wait on each other. All of them go at once: 100,000 took 0.07 seconds on the Mac, for one single visit, and small steps could leave some for days. These functions may search tries by index only. When nobody visits at all, the daily clean-up of T-008 removes them, like everything else in the data table of SPEC.md.
- Slowing down starts at 50 tries in 15 minutes from everywhere together and grows to 5 seconds for each try.
- One IPv6 customer has a whole block of addresses, so the first half of the address counts.
- If the database or the key is missing, the door stays shut.

## Test photos
They stay in `private/` in the lead's folder, which git ignores. Only made-up documents and cards are used. The repo gets counts and check codes, never pictures of the owner's things. An automatic check rejects photos added anywhere else.
