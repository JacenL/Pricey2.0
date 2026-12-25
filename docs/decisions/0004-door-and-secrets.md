# 0004: The private door
Status: accepted, 25 December 2026.

## Decision
One shared password, checked by our own server. Vercel's own password protection costs $20 a month, so we do not use it.

## Rules
- Every page and every server route except the password page checks the session. Test each route without one.
- Compare passwords in constant time. Store only a slow hash.
- The session cookie is signed, HttpOnly, Secure and SameSite=Lax, and carries a key version.
- Keep the password hash and the current key version in Postgres, and check the version on every request. Vercel keeps older copies of the site running with their old settings, so a password kept only in its settings would still work there. Test a password change against an older copy.
- Until the door exists, the phone check page answers "not found" on the main address. It works on the protected ones.
- Turn on Vercel's free protection for every address except the main one. Preview copies get no real keys and no real database.
- Routes that change something or spend credit accept only POST from our own origin.
- Count wrong tries in Postgres, because server memory is not shared between requests. Use the address header Vercel sets itself, never one the visitor can send.
- Phones on one mobile network can share an address. That is why the block lasts only 15 minutes and does not touch people already signed in.
- Limit paid lookups and queued names per session as well as overall. A session is a phone, not a person: clearing cookies starts a new one, so the overall limit is the real one.
- Limit picture size and type. Never log request contents on the picture route.
- No admin page. The lead reads corrections, typed names and spending straight from the database.
- Keys live in `.env.local` on the Mac and in Vercel's secret store. Never in the repo, chat or browser code.

## Test photos
They stay in `private/` in the lead's folder, which git ignores. Only made-up documents and cards are used. The repo gets counts and check codes, never pictures of the owner's things. An automatic check rejects photos added anywhere else.
