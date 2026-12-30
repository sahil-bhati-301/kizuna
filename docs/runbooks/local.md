# Run Kizuna on your own computer

No accounts needed. Checked on Linux on 2026-12-30. On Windows, use Ubuntu inside WSL (`wsl --install`) with Docker Desktop's WSL integration on: `pnpm db:migrate` and the release build need Linux tools.

## Once

In Ubuntu, with git, bzip2 and nvm installed, from the project folder:

```
nvm install
corepack enable
pnpm install
pnpm db:up
pnpm db:migrate
pnpm --filter @kizuna/pipeline release:build
pnpm --filter @kizuna/pipeline release:load
```

After pulling new code, run `pnpm install` and `pnpm db:migrate` again. Repeat the two release commands when the release version changes.

## Each time

Window 1 (API):

```
pnpm db:up
export DATABASE_URL=postgres://kizuna:kizuna@localhost:5432/kizuna
export LOG_HASH_KEY=any-long-text-you-like
pnpm --filter @kizuna/server dev
```

Window 2 (web): `pnpm --filter @kizuna/web dev`

Open <http://localhost:3000> and ask for a sign-in link with any email address. No email is sent: copy the link from <http://localhost:3000/api/dev/mailbox>. Stop the database with `pnpm db:down`; your data is kept.

## Limits

- Google sign-in needs `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`; without them the button shows an error.
- This set-up connects as the database owner, so row-level security is not exercised. The automated tests cover it.
- Real email, HTTPS and hosting can only be tested on staging (W15, docs/runbooks/staging.md).
