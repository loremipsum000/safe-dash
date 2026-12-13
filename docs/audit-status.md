# External audit follow-up

Local verification on 13 December 2026 used the release snapshot ending at Optimism block
160,756,415. The references below use the original audit IDs. The individual changes supersede the
proposed patch. Applying that patch again would overwrite several decisions.

## What was checked

| Check                                         | Result                                                                                                                                                               |
| --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TypeScript, ESLint and both production builds | Passed                                                                                                                                                               |
| Portable test suite                           | 124 passed and one optional full-ledger check skipped                                                                                                                |
| Same suite with a matching read-only ledger   | 125 passed with no skips                                                                                                                                             |
| Production request handlers                   | Two checks passed in process. They cover the file traces for all 14 entries and exercise the dashboard pages, redirects and six APIs.                                |
| Full Positions download                       | The production handler and download client combined 13 parts into one CSV with one header and 642,574 distinct addresses.                                            |
| Borrower coverage                             | The build reconciled 113,291 funded Safes, 10,631 borrowers and the exposure totals. All borrowers had the data required for an estimate using the configured rates. |
| Alert grouping                                | 1,220 receipt logs across 587 multi-log transaction, Safe and action groups produced 587 messages in memory.                                                         |
| Browser suite                                 | Playwright discovered 10 cases. The local environment denied the server's request to listen on loopback. Browser verification remains open.                          |

The full ledger matched the release block and hash. No live alert was sent. The operator checks used
a simulated Optimism response for a successful height read after the live provider returned an
unavailable result. The tests verify configured Product LTVs against reserve identity and borrower
coverage. They do not retrieve new rates from ether.fi.

## Changes by area

### Data, exports and notifications

- **D-01, D-02, D-04 through D-06, D-18, D-21 and D-25.** Product rates bind to reserve ID, symbol
  and token address. The deployment check reconciles raw borrower debt and collateral, requires
  complete estimates and rejects an aggregate exposure difference of one cent or more. Shared
  formatters handle negative amounts, fractions of a cent and ratios just above and below 100%. The
  [data guide](data-contract.md) lists the rate sources and rounding choices.
- **D-07, D-08, D-17, S-02, S-07 and P-02.** A missing ledger fails before the response sends a CSV
  header. Portable and full-ledger publishers use the same event indexes. Hosted parts have a
  50,000-row cap and publish their snapshot time and total row count. The client rejects mixed
  snapshots, changed columns, malformed records and incomplete downloads.
- **D-10 and D-11.** Grouped alerts preserve individual assets, debt repaid and collateral seized. A
  rollback removes pending alerts and health samples after the rollback point. Delivery waits for a
  successful checkpoint check. Previously delivered messages retain their IDs.
- **D-14 through D-16, D-20, D-22, D-23 and D-26.** Charts and queries align interval boundaries.
  Report readers validate stored data before caching it. Distinct address counts are separate from
  event counts. Pricing retries can rebuild stale hours. A missing trend period uses a matching
  ledger or stops the refresh.

### Dashboard and backend

- **UI-01, UI-03 through UI-16 and UI-18 through UI-20.** Changes cover loading, filters, keyboard
  focus, search selection, paging, receipt coverage, export availability, table headings, copy
  feedback and chart controls. The asset list keeps values aligned with the Collateral and Debt
  switch and reserves the right padding for the scrollbar. The browser cases include widths of 1440,
  1029 and 390 pixels.
- **A-01 through A-10.** Amounts, health, display formatting, report publication, ledger access,
  receipt selection, export iteration, chart inspection, plotting and position rows now have
  separate modules. Capture keys retain the encodings used by both existing SQLite stores. The
  [architecture notes](architecture.md) explain the continued use of the supplemental capture and
  full index.
- **S-01 and S-03 through S-11.** Writable servers default to loopback. Configuring `OPERATOR_TOKEN`
  enables HTTP Basic for operator requests. Job startup requires a same-origin loopback POST. The
  app limits request rates and simultaneous lookups, avoids large address arrays, isolates
  preference cookies and refuses a writable build started in snapshot mode. See
  [operations](operations.md) for private proxy deployment and per-instance limits.
- **P-01 and P-03 through P-06.** File lists are route-specific. Bounded public caches expire when
  source files change. Complete addresses use indexed lookups. The builders add partial indexes for
  the all-time directory and borrower health bands. Queries remain compatible with the unmodified
  release databases.
- **T-01 through T-12 and H-01, H-03 through H-10.** Tests cover receipt paging with and without
  optional indexes, derived health factors, fixed cookie and SQL key examples, browser-specific
  labels, arithmetic boundaries, API failures and recovery. CI includes lint, type checks, tests, a
  snapshot build, routes and Chromium. [Contributing](../CONTRIBUTING.md) explains how to rerun
  them.

## Behavior kept deliberately

- **D-09.** The first watch reading sets a baseline. Later downward crossings produce an alert.
- **D-12 and D-13.** A numeric minimum applies to priced liquidations too. All events shows every
  size. Token amount sorts quantity and the table retains USD context.
- **D-19 and D-24.** The OP index requires the validated two-second cadence. Opening balances use
  the preceding block so the first event counts towards the change.
- **UI-02, UI-17 and P-08.** The action filter carries into Accounts. The empty label query can show
  the full label list. The chart retains the all-time default and hosted transaction rows cover the
  final day.

## Remaining work

- **Browser and hosted verification.** The in-process checks do not verify rendered geometry, focus
  or network transport. Run the Chromium job on a host that can start a loopback server. A deployed
  Vercel run and GitHub Actions results are still outstanding.
- **P-01, P-03, P-07 and H-02.** Traced public data alone is 40.2 MiB for block status, 71.6 MiB for
  Positions, 94.6 MiB for Analytics, 136.6 MiB for exports and 161.5 MiB for a Safe detail page.
  Several entries still exceed the audit's 60 MB target. The snapshot remains in Git. Evaluate a
  separate data distribution plan before changing how an offline checkout works. New indexes take
  effect on the next publisher run. Production latency still needs measurement.
- **A-05.** The activity board and its plot are each under 300 lines. Other components, including
  global search, risk overview and Safe details, remain above the suggested size.
- **H-01 and repository history.** Package metadata and contribution instructions are present. The
  owner has not selected a license. Commit history and attribution are unchanged. The subjective
  authorship score is outside the functional fixes.
