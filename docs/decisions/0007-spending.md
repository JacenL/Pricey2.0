# 0007: The spending limit
Status: proposed, 25 December 2026. Covers S6.3, S3.8 and the spending rules in 0002.

## Decision
Every paid call goes through `paidCall` in `src/server/spending.ts`. The limits and the record live in Postgres (`0004_spending.sql`), because the server's own memory is not shared between requests.

1. **Reserve first.** One database step checks the limit for the day, the limit in total and the calls of this phone today, and counts the most the call can cost. No reservation, no call.
2. **Then call**, once, with a time limit. Nothing is repeated by itself.
3. **Then settle** to the real cost and save the answer.

## Rules
- **The limits** are one row in the database: dollars a day, dollars in total, and calls a day for one phone. They start at 0, so nothing can be spent until the lead sets them with `scripts/set-limits.mjs`. A day limit of 0 pauses everything. The amounts are private and never in this repo.
- **Taps at the same moment** wait for each other on that row, for a few milliseconds. On 25 December 2026, 40 calls at once on Neon with money for one gave exactly one "go", five times out of five. Without the lock it was 20.
- **An unknown outcome counts in full.** That is a time-out, a lost connection, a crash, an answer without a readable cost, or a cost too large to be a safe integer after rounding up. Only `NotCharged` gives the reservation back, for calls that certainly cost nothing. The lead can fill in an unknown cost later: `select finish_paid_call(<id>, <millionths of a dollar>)`. Not while the call may still answer, which is until its end is written down or a day has passed: another call could spend that money, and the answer would then cost it a second time.
- **Asking again** with the same request ID gives the finished answer and pays nothing. While the first call runs, the answer is "busy". After a call that failed it makes a new reservation, and only because a person asked.
- **Stopping a call does not prove that it ended.** At the time limit the call is told to stop, and gets two more seconds to answer or fail. An answer that still comes counts. If neither comes, the person sees that it failed, but the same request cannot be made again until the first call has ended.
- **A call whose end nobody wrote down is "lost"**: the server stopped, the database was away for all three tries, or the answer could not be saved. It may have been paid for, so the same request never makes another call. The person has to tap again, which is a new request.
- **A reservation that fails or arrives late starts nothing.** The database holds a request 15 seconds longer than its call may take: five for a late start, two for a late answer, five for writing down the end, and three to spare. Each try has its own ID (`try_id`). If the reservation fails, hangs longer than five seconds or arrives late, no call is made and `undo_paid_call` runs up to three times: once before the person gets an answer, then after 1 and 5 seconds, which the caller keeps alive with `later` (`after` from next/server): if the request still has that try and no known end, the money and the phone's call go back and the request may be made again; if the reservation has not arrived yet, a mark stops a late `begin_paid_call` with that try ID from reserving anything and answers "lost". The marks are deleted with the requests.
- **The saved answer is locked.** It can hold text read from a picture, which may not reach the database before the person confirms it (S5.5, S3.3). So it is encrypted with a key made from the request ID, which only the phone knows. The database keeps a one-way code of that ID.
- **Kept:** time, service, model and cost for one year. The request, the phone's session ID and the locked answer for one day. The total stays in the limits row, so deleting old records never frees money.
- The day starts at midnight UTC. The time is read once, after the lock, and each call remembers the day it counted against. Money given back for a call from yesterday does not make today's limit larger.

## The migration
`0004_spending.sql` changed several times before it landed. No copy of the database has ever kept an earlier version: on 26 December 2026 `schema_migrations` of `dev` held 0001 to 0003, and `production` was empty. From the day it lands it never changes again.

## Not covered here
What each call may cost at most is decided where the call is made, by capping tokens, picture sizes and searches. The credit at Anthropic is one amount for every copy of the site, so the limits of `production` and `dev` together must stay below it.
