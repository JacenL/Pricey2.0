# Pricey2.0
open your camera and watch the prices show up

Point your phone at something, tap the box around it, and see what it is and what it costs today. A hobby project, still being built.

## Run it
The whole site is behind a password, and the password lives in a database. So it needs a database, also on your own computer.

1. Install Node 24 or newer and pnpm, then run `scripts/install.sh`.
2. Make a free database at [neon.com](https://neon.com).
3. `cp .env.example .env.local` and fill it in. The file says what each line is.
4. Tell the scripts which database is yours: in `src/db/copy.ts`, replace the code after `dev` with that of your Neon branch ID (`printf %s br-your-branch-id | shasum -a 256`).
5. `node scripts/migrate.mjs dev` makes the tables, and `node scripts/set-password.mjs dev` asks for a password.
6. `node scripts/get-models.mjs` fetches the two models (50 MB).
7. `pnpm dev`, then open http://localhost:3000 and use that password.

`pnpm test` needs none of this, only step 1.

## Find your way
- What it should do: [SPEC.md](SPEC.md)
- Why it is built this way: [docs/decisions/](docs/decisions/)
- How the AI agents work here: [AGENTS.md](AGENTS.md)
