---
name: ship-task
description: Use when given a task ID to build. Takes it from brief to landed.
---
1. Check that you are on the branch task/<ID>-short-name. The lead creates it
   with that name, because renaming fails in the sandbox. Then git fetch origin,
   git merge origin/next and scripts/install.sh. Read tasks/<ID>.md, the matching
   parts of SPEC.md and the nearby code.
2. Build it in small commits. Run the related tests as you go.
3. Run the done-check skill. Fix whatever fails.
4. Merge the latest origin/next, rerun the checks and push. The last commit
   message says what changed and lists evidence, decisions and doubts.
5. Watch CI with gh run watch. Fix and push until it is green.
6. Run scripts/request-review.sh <branch> <reviewer>, using the reviewer named
   in the brief. It must be another company's model. Fix every real bug from
   the review before asking again, so reviews are not wasted.
7. When the review passes, run scripts/land.sh <branch>. It adds the work to
   next. Tell the lead about any sensitive files it lists.
8. If git or the scripts do not work in your sandbox (Codex and Antigravity),
   stop after step 3 and say what you changed and how you checked it. The lead
   commits, pushes, asks for the review and lands it.
9. Same failure three times, or three review rounds without a pass? Write down
   what you tried and learned, and tell the lead to reassign it.
