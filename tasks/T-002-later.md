# T-002: fix later

Rare mix-ups of ids between things of the same kind, as the owner allowed on 27 December 2026 (see "What blocks this task" in tasks/T-002.md). In all three only one of two watches is seen, and it stands where either could be. It keeps an id where a new one would be right. All boxes are 0.1 wide.

- **As far from both.** At 0.20 and 0.40, then 0.24 and 0.42, then only one at 0.33: it gets id 1. `matchGroup` in `src/vision/follow.ts` ends in `matchBest`, which does not ask whether two tracks fit about as well.
- **One moves, one stands still.** At 0.20 and 0.35, then 0.25 and 0.35, then only one at 0.32: it gets id 1.
- **Seen only once.** One at 0.20, then two at 0.30 and 0.42, then only one at 0.40: it gets id 1, although the second one may have moved a little.

A try to fix all three broke the rule "a thing that is only seen faintly" in `tests/vision/same.test.ts` (7 of 4,000 stories), so it was not taken over.
