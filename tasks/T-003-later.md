# T-003: fix later

Harmless findings about the bulk tool, as the owner allowed on 26 December 2026 (see "What blocks this tool" in tasks/T-003.md).

- `src/catalogue/types.ts`, `sourceLink`: a right link such as `https://example.com/iphone-15/12345678` is refused, because "15" and "12345678" together look like a phone number. Nothing is saved, and the report says which link it is. Reading each piece alone is no fix: then `/a-887/5334384` passes.
- `src/catalogue/types.ts`, `pinWord`: a PIN in letters before its label ("Mockword PIN", "Mockword is PIN") is accepted. The product "Ai Pin" has the same form.
- `src/catalogue/types.ts`, `oneDigit`: "Pass 7" and "Secret 7" are accepted. Both could be products.
