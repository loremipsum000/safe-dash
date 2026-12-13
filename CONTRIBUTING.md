# Working on Safe Dash

Use Node.js 22.x (22.18 or newer) and pnpm 9.15.3. Install with `pnpm install --frozen-lockfile`.
Use `SNAPSHOT_MODE=1 pnpm dev` for a local preview using only the public snapshot. The
[operations guide](docs/operations.md) describes the writable environment.

## Checks

Run the same checks as GitHub Actions in a clean checkout with the bundled data.

```sh
pnpm lint
pnpm check
pnpm test
pnpm build:vercel
pnpm test:routes
pnpm exec playwright install chromium
pnpm test:browser
```

The build verifies the nine public files in `data/` and rejects extra files. Use a clean release
checkout for these checks. Keep your indexer data and local preferences in their own working
directory. Do not remove private files to make a build pass.

The unit suite needs no provider credentials. It runs the synthetic receipt ledger on every
checkout. Set `TEST_LEDGER_PATH` to a local `market.sqlite` to run the additional full-history test.
The file is opened read-only and must contain the snapshot block and hash. Without it, that check is
reported as skipped.

The route tests exercise the production build on a temporary loopback port and inspect the file
traces for each page and API. In an environment without permission to open a port, use
`ROUTE_TEST_IN_PROCESS=1 pnpm test:routes` after the snapshot build. This runs the assertions
against the compiled Next.js request handler. The browser suite still requires a server and
Chromium.

## Changes to data and interface

- Add a regression test that fails on the old behavior. Keep the expected result independent of the
  code being tested.
- Change the publisher for generated data. Use a temporary database for fixtures. Never hand-edit
  the bundled SQLite files.
- Keep the URL, table and CSV filters in agreement. Check keyboard navigation, loading and empty
  states if a control changes.
- Format edited files with `pnpm format <file>`. Include verification results and any snapshot or
  provider assumptions in the pull request.
- Exclude credentials, personalized labels, watches and local ledgers from changes. Check the staged
  file list before committing.
