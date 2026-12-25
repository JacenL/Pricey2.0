---
name: fix-bug
description: Use when something is broken or a test fails unexpectedly.
---
1. Reproduce it with a test that fails because of the bug.
2. List likely causes. Test them one at a time and note the evidence.
3. Make the smallest change that fixes the cause, not the symptom.
4. Show that the new test passes and the full check still does.
5. Ask what would have caught this earlier. Add that check if it is cheap.
