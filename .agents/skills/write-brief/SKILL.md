---
name: write-brief
description: Use when turning part of the approved spec into a task for one agent.
---
1. Read SPEC.md and the code the task touches.
2. Cut a slice one agent can finish and a reviewer can read in one sitting.
   Prefer a whole thin feature in its own folder over a layer of many.
3. Write tasks/<ID>.md from tasks/TEMPLATE.md. IDs look like T-012.
4. Write tasks/<ID>.paths: one path per line from the repo root. End folders
   with a slash.
5. Run scripts/check-overlap.sh with this ID and every open task ID. If two
   overlap, change the slices or run them one after the other.
