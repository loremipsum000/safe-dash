# Architecture decisions

## Registry, market and supplemental captures

The SafeFactory registry supplies the denominator for Positions. Every deployment has an ordinal,
including an empty Safe. `lib/publish-census.ts` publishes the balances at a single verified block.
`lib/census.ts` reads the report, filters and pages. The market ledger also contains users outside
the factory. Counting just its addresses would omit idle Safes and include external participants.

The full market index supports account-level queries across the history of the Spoke. The portable
distribution keeps the aggregated report and a day of indexed receipts. A separate capture retains
the original portfolio and historical records for Safe profiles and offline analysis. Its addresses
and time windows differ from the full registry. Replacing the market totals with capture totals
would change their meaning.

Both ledger builders use `lib/receipt-schema.ts`. Legacy databases without optional indexes remain
readable. `lib/capture-key.ts` preserves the existing keys for live balances and signals. A change
to history windows invalidates signal history while the balance refresh still tracks missing
accounts.

## Fixed-point amounts and display

The Spoke reports collateral with 26 decimals, debt with 53 and the health factor with 18.
Comparisons use the raw integers in a common scale. Headline debt comes directly from the account
totals. The asset breakdown prices individual token balances at 26 decimals. The release check
allows less than one cent of aggregate rounding difference and separately reconciles the headline.

Overview amounts round to whole dollars from $10. Individual Safe balances keep cents below $100.
Nonzero sub-cent amounts retain the sign. Near a 100% debt ratio, the UI shows extra precision or an
inequality so unequal amounts do not appear equal. Product LTVs are keyed by reserve ID, symbol and
token address. An unknown mapping makes the borrowing-power estimate unavailable. See the
[rate sources](data-contract.md#safe-history).

## Snapshot and time boundaries

The registry, census and history are validated against their respective source blocks. Builders
publish completed files by atomic replacement. Caches check file identity, size and timestamps so a
replacement can invalidate data even when the modification time stays the same. Keep a single
database open during each streamed export. Each hosted part also reports its source time and row
count.

The ledger reconstructs OP timestamps using two-second block intervals between validated anchors. If
the observed cadence changes, pause publication and review the block-to-time conversion. Analytics
uses half-open time ranges. A trend's opening balance comes from the block before the first event in
the range, so activity in the first block contributes to the measured change.

## Hosted data and operator access

The public snapshot has no indexer start route available to visitors. Its personal edits live in
HTTP-only cookies. Local operator preferences live in persistent SQLite files. Server routes trace
only the public files listed in `lib/snapshot-files.mjs`. Some pages still require several
databases. See [remaining work](audit-status.md#remaining-work) for the size tradeoff.

## Interface

- **Risk first.** Positions open closest to the 1.00 threshold. The 1.10 band is a triage choice.
  Classification uses the raw health factor before formatting, and zero debt has its own state.
- **Activity as evidence.** Count Spoke events once and link each retained receipt back to its log.
  The table rounds token amounts to at most two decimal places. Positive amounts below 0.01 display
  as <0.01. Hover for the exact amount. Sorting and calculations retain the original units.
- **One snapshot block.** Collateral uses the Spoke's 26-decimal value, debt uses its 53-decimal ray
  value, and HF uses 18 decimals. A failed full-market read stops publication until it succeeds.
- **Dark interface.** Locally hosted Geist, tabular figures and alignment-aware sort indicators keep
  numbers easy to compare. Amber and red carry risk alongside text labels.

The dashboard uses the custom icon set for action and navigation artwork. Lucide supplies additional
controls and indicators. The package lock pins both dependencies.

Action icons use `@loremipsum000/iconography`, whose artwork is adapted from
[coolicons v4.1](https://github.com/krystonschwarze/coolicons/releases/tag/v4.1) by Kryston Schwarze
under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

[ether.fi Borrow docs](https://etherfi.gitbook.io/etherfi/products/borrow) ·
[Cash v3 contracts](https://github.com/etherfi-protocol/cash-v3) ·
[Deployed Spoke interface](https://github.com/etherfi-protocol/aave-v4/blob/5635234e2ec39205b9f4c7c699354f24f4c28016/src/spoke/interfaces/ISpoke.sol)
· [Brand reference](https://www.ether.fi/)
