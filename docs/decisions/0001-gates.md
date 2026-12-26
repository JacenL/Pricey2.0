# 0001: How work reaches next and main, and proof that the gates hold
Status: accepted, 25 December 2026.

## Decision
Finished work lands on `next` through `scripts/land.sh`, which needs green checks and a passing review of that exact commit by another company's model. Only the owner merges `next` into `main`.

## Proof
Each gate was tried on 25 December 2026.

| Tried | Result |
| --- | --- |
| Land a branch with a failing test (`lead/probe-fail`) | Refused: `checks: failure, cross-review: missing` |
| Land a branch with green checks and no review (`lead/gates`) | Refused: `checks: success, cross-review: missing` |
| Land it after a passing review and one more commit | Refused: `checks: success, cross-review: missing` |
| A task branch that edits a file outside its paths (`task/T-000-scope`) | The checks failed: `Out of scope: README.md` |
| Push directly to `main` | GitHub refused: `GH013: Changes must be made through a pull request` |
| Land a clean, reviewed change to a sensitive file | Landed on `next`, named `.agents/owner-paths.txt`, and `main` did not move |

Codex reviewed the first version of `lead/gates` and Antigravity the second. The probe branches and the probe task are gone.

## What is not enforced
- GitHub cannot tell the owner and the lead apart, because they share an account. What keeps the lead from merging into `main` is a denied command, a second model that checks commands, and its instructions.
- The review result is posted by a script on the owner's Mac, so it is a working rule and not a security boundary.
- If the repo becomes private on a free plan, the GitHub locks stop working.
- Strangers are blocked from commenting until June 2027. Then it must be renewed.

## Things that work differently here
- Codex may not be able to commit, and Antigravity cannot use git at all. The lead commits and lands for them, and reviewers get the change as `review.diff`.
- Agents cannot write to `.claude/skills`. The owner runs `scripts/link-skills.sh` after a skill is added.
- Review reports are public, so the script removes folder names from the owner's Mac first.
