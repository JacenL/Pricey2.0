---
name: done-check
description: Use before asking for a review or calling any work finished.
---
1. Run the full check command from AGENTS.md. Keep the real output.
2. Start the app and use the changed feature the way a person would. Take a
   screenshot if it is visible. Try one wrong input and one empty state.
3. Match every acceptance scenario in the brief to a test or a screenshot.
4. Run scripts/check-scope.sh <ID>.
5. Read your own diff once as a stranger. Remove leftovers and debug code.
6. Report failures plainly.
