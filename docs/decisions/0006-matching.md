# 0006: Matching a tap
Status: proposed, 25 December 2026. Covers step 3 of 0002.

## Decision
The phone sends 512 numbers to `POST /api/match`. One question to the database checks the door (and clears old password tries, as every use of a session does), finds the nearest known looks and reads their checked prices. The answer is one sure item, or "unsure" with up to three choices.

## The rule
- **Photo:** how alike the tap and a look's best reference photo are, from -1 to 1.
- **Digits:** every comparison with a limit is made as if rounded to three digits. The limits are estimates with two, and the database adds up 512 small numbers and can be off in the fifth digit.
- **Score:** photo plus how well the tap fits the look's written description. Looks are ordered by score.
- The phone gets one answer only when the best look has a photo of at least 0.77, a score at least 0.10 ahead of the next look, a photo at least 0.03 ahead of every other known look's best photo, and certainly no near twin. A fitting name may reorder looks, but it never makes up for a poor photo or one that is not clearly ahead on its own.
- Anything else is "unsure". The best three looks with a photo of at least 0.65 become choices, even when looks with a better name and a poorer photo stand before them. They are for when no closer look is possible (S3.5). Things outside the database get choices too, so the page must always offer "none of these".

## Why so simple
A formula with ten inputs did no better on 1,366 public photos of 1,122 looks, with 30% of the looks taken out as unknowns. Limits were set on half of the looks and judged on the other half:

| | Answered | Right when answered | Refused when unknown |
|---|---|---|---|
| Photo only | 44% | 95% | 96% |
| Photo plus name | 53% | 95% | 94% |
| Scaled for each tap, as in the longer formula | 54% | 95% | 94% |

We start with stricter limits. Measured on those 1,366 public photos and 1,122 looks across six rounds with 30% of the looks left out, answered / right / unknown things refused went from 47.0 / 96.2 / 96.0 percent before the 0.03 photo lead to 46.6 / 96.3 / 96.1 now. For cars alone it went from 28.0 / 90.0 / 93.4 to 27.4 / 89.8 / 93.4. In that set no sure answer had a better photo elsewhere, so the photo-lead rule is a guard rather than a gain. These are first values: the practice set decides (S1.3, S1.4). Near twins are not in these numbers, and they lower the answered share further.

## Speed
Measured on 25 December 2026 from the owner's Mac to Neon, with made-up items and four photos each. The trip alone takes about 20 ms.

| Items | Whole question, middle | 95% |
|---|---|---|
| 1,000 | 39 ms | 60 ms |
| 5,000 | 148 ms | 164 ms |

So reading every fingerprint is fine for version 1 (S5.1). Look at an index before the database reaches 5,000 items.

## Rules
- The phone names the model files that made its numbers. Anything but the current ones is refused (S5.6).
- The server never logs or saves the numbers.
- A look without a name fingerprint is not known yet, so it is never matched. No database held any item when 0003 came, so nothing disappears. The bulk tool saves the fingerprints from then on (T-022), and no item is added to a real database before that has landed.
- A name fingerprint never changes, like every fact in 0005. A look with another name is a new look with a new one.
- Only checked versions and checked prices are sent. A version without a price is sent without one (S3.6).
