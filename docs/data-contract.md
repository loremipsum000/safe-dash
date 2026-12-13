# Data and calculations

The dashboard combines several observations. Check each view's source block and UTC time.
[Operations](operations.md) explains how to refresh the reports.

## Data in the bundled capture

**Positions** opens on the latest complete Optimism SafeFactory snapshot in `data/positions.db`. The
bundled capture holds 642,574 deployments through block 160,756,415 (12 December 2026). Of these,
113,291 carry balances and 10,631 carry debt. Analytics also includes Spoke participants outside the
factory. They retain their lending history and are excluded from Safe totals.

Positions groups each Safe by its use of this Optimism lending market. **Borrowers** have
outstanding debt. **Supply only** Safes have assets supplied without debt. **Exited** Safes have
past lending events and no remaining balances. **Idle** Safes have no indexed lending activity or
open balances. These groups describe addresses at the published block. A Safe can still be active
elsewhere. Choosing a group with no balance clears any incompatible size or chart filter.

In local mode the header ring fills over the five minutes between scheduled checks. Hover or focus
it to see the snapshot in local time, its OP block and update status. The network height can be
ahead of the finalized data. The Analytics header shows the indexed range for its own report.

### Positions and risk

- **Positions** opens in risk order. Hover over a Safe address or tab to its bookmark to add or edit
  a label. Sort, search by address or label, filter by health or asset, and jump to a page. The
  server filters the full registry before returning 30 rows. The KPI cards, chart totals and table
  share one block. The market series grows from observed snapshots, with recent readings over 24
  hours and longer comparisons as daily data accumulates.
- **KPI history** uses the actual time between finalized snapshots. The header shows the observed
  UTC interval. The cards use up to 24 hours of recent readings, with longer windows available as
  history accumulates. The dot follows the curve while the tooltip shows the nearest recorded
  snapshot. Focus the chart and use the arrow keys to move between readings. Hover or focus a card
  label for context. Debt concentration ranks the ten largest borrowers separately at each reading.

Hover over an asset row or donut slice to see its share. The five largest assets have their own
slices. Scroll the asset list to see all balances, or select the combined slice to jump past the top
five. Select a health band, slice or asset to narrow the positions table. Select it again to clear
that chart filter while keeping the lending group and minimum size. Assets marked **Supply only**
are excluded from collateral exposure.

On a Safe, collateral rows show each asset’s share of active collateral. Token links use CoinGecko
when available and identify underlying markets for wrappers. Other tokens link to a matching
GeckoTerminal market or the exact Optimism contract.

In writable mode, choose **Add label** on any factory-verified Safe to save a searchable name in
`data/labels.sqlite`. Anyone with access to this instance can view and edit labels. On a hosted
snapshot, only the published defaults are shared. Personal edits stay in the current browser. Names
must be unique after normalization, ignoring case and repeated spaces. Use the folder button beside
**Labels** to group several names, or choose a group while editing one name. Leave the group empty
to ungroup. Use a row’s pin to move it to **Pinned**. Unpinning returns it to its original group or
to the individual labels. The collapsed list and the icon rail show up to five recent pins. The
expanded list scrolls after ten rows. Group expansion is saved in this browser.

### Safe exports

The hosted dashboard downloads batches of up to 50,000 rows and combines them into one CSV. API
clients should start with `part=1` and use the `X-Export-Parts` response header to request the
remaining parts. Check that `X-Export-Snapshot` and `X-Export-Rows` stay the same between requests.
Each part includes its own header. The dashboard checks the column names, snapshot time and number
of records before offering the combined file. Quoted newlines count as part of a field. Unpaged
requests above the limit return HTTP 413.

Set filters in **Positions**, **Accounts**, **Activity**, **Trends** or **Notifications** and select
**Export**. The CSV includes all matching verified Safe addresses across every page. External
accounts are excluded. Each address has its own row, including its saved label if present. Treat the
download as private if your labels contain personal information.

- **Positions** combines lending group, address or label, health band or asset, and minimum size. A
  Safe qualifies if either collateral or debt reaches the selected USD threshold. The file preserves
  the table sort and includes the measurement block and time.
- **Accounts** uses the period, action, scope and search. Choose **All deployed Safes** with all
  actions to include inactive deployments.
- **Activity** counts matching events by Safe for the selected period, action, address or label
  search and USD minimum. Hosted exports use the same 24-hour limit as the hosted table.
  **Notifications** groups matching alerts by Safe and includes the most recent event and time.
- **Trends** exports balances and changes for the selected window and filters within the tracked
  large-account cohort.

The server streams CSV in batches, escapes spreadsheet formula prefixes in labels and excludes the
page number. A new finalized snapshot can arrive between viewing and downloading.

### All-time Analytics

All three tables have 30 rows per page. Select the magnifying glass just before the table filters to
search by address or label. Press Escape to clear and close the search. Hover over the page controls
for the filtered result count. Enter a page number and press Enter to jump directly to it. Analytics
opens on **All**.

The market history starts at Spoke deployment, OP Mainnet block 154,915,790 on 30 July 2026. The
timestamp and block in the Analytics header identify the end of the published report. The directory
includes every address with a supply, withdrawal, borrow, repayment or liquidation in the indexed
interval, including closed positions. Addresses can represent multiple people and one person can
have multiple addresses. This counts the Spoke event’s user, which can differ from the transaction
sender. The active count excludes Safes that never used this Spoke.

- **Accounts** ranks addresses by gross dollar volume at closing reserve prices. Select a chart
  action to find addresses that performed it. The table keeps the other action totals for context.
  The $100K filter requires at least one of the four non-liquidation action totals to reach $100K in
  the selected period. Search by address or saved label. Every address opens its lending profile. A
  wallet icon identifies an account outside the ether.fi Safe registry.
- **All deployed Safes** in the account filter includes inactive addresses in factory order, newest
  first. It uses the Optimism factory’s `numContractsDeployed()` and
  `getDeployedAddresses(start, n)` at the report block. Search by full or partial address, or a
  saved label. Enter a page number in the pagination control and press Enter to jump through large
  results. Changing to an action filters the list to verified Safes active in that action. This
  selection affects the table and export. The chart and volume totals still describe Spoke activity.
- The release includes `data/factory.db`. Run `node scripts/factory.ts` to build it from scratch if
  absent. After the initial receipt backfill, the five-minute job checks the previous deployment and
  both block hashes before appending new addresses. The footer shows the last complete factory
  block. Live balances are fetched when you open a profile.
- **Activity** uses the local indexed receipts for the same action and period. The source archive
  includes the all-time chart and directory in `data/market-history.db`. The full transaction index
  stays local. On a fresh installation run `pnpm history` to populate complete receipt pages and
  per-address lending history.
- **Trends** retains the separate 90-day balance study. Its date and period controls apply to that
  table alone. Existing `/whales` links redirect there.

### Collateral trends

The separate 90-day balance scan covers **6,616,382** lending logs from **104,765** active addresses
between Optimism blocks 156,830,474 and 160,718,473 inclusive, ending 12 Dec 2026 at 00:35:23 UTC.
The dashboard screens by action volume, liquidation and existing portfolio membership. It verified
7,303 of 7,305 candidate addresses with the ether.fi SafeFactory.

- The daily series covers 1,724 verified Safes. Each had $100K or more in closing collateral,
  closing debt or at least one of the four 90-day gross activity totals. This keeps closed positions
  in the analysis. It can miss inactive holders and low-turnover accounts outside the tracked group.
  A Safe address does not necessarily represent one customer.
- Select a trend to compare daily collateral and debt. **Below $10K** lists Safes whose collateral
  reached $100K within the period and finished below $10K. Other views measure the change from the
  first reading. Select a volume card to rank accounts by that action. The scope, search, period,
  page and sort are saved in the URL.
- Activity uses closing reserve prices. Gross supply and withdrawal can both include the same asset
  conversion. Balances use on-chain values from each sample block and can change with prices,
  interest and operations. Daily readings can miss intraday peaks.
- The package contains large-account history and a read-only public subset of 842,550 lending
  receipts. The full local address index is rebuildable.

### Activity and fees

Activity and Notifications mark event sizes starting at 🦐 $1K, 🐟 $10K, 🐬 $30K, 🦈 $100K, 🐋 $300K
and 🐳 $1M. Each lower bound is inclusive. Smaller and unpriced events have no marker. Hover for the
dollar value and range. Lending receipts use the primary amount at the displayed reserve prices. For
liquidations this is the debt repaid. Grouped notifications use the action total, and balance drops
use the decline from peak. Individual account tables omit the markers.

In **All**, **Gross volume** adds supplies, withdrawals, borrows, repayments and liquidations. **Net
deposits** subtracts withdrawals from supplies at the same snapshot prices. Positive values indicate
net inflows and negative values indicate net outflows. Both figures follow the selected period.
Hover over a bar to see that interval's breakdown.

The **Volume** chart values token amounts at the snapshot's reserve prices. Analytics opens on
**All** with the market history installed. The first daily bar starts at deployment and can be
shorter than 24 hours. Each timeframe ends at the snapshot. **24h** uses 24 one-hour bars. **7D**,
**30D** and **90D** use one 24-hour bar per day. Each tick labels the end of its interval. A shorter
capture shows its available coverage. Hover or focus a bar for its UTC interval and action
breakdown.

The **Largest tx** links open the largest priced transaction for each action on OP Etherscan. Logs
of the same kind in one transaction are added together. The Safe column links every participating
position for that action in the leading transaction. Liquidations include profile links for every
distinct affected Safe in the interval. Click or tap a bar to pin its details. Click again, click
outside or press Escape to dismiss. The table also respects its address or label search and USD
minimum. Pinning a chart bar leaves the list unchanged.

Select **Token amount** to sort all matching receipts by token quantity, largest first, then
smallest first. A third click restores newest first. For liquidations, the chart and amount sort
both use the debt repaid.

Hover or focus a liquidation bar or the information icon beside a receipt. Gross fees are the value
of collateral seized less the value of debt repaid. Estimated protocol revenue is the seized
collateral value multiplied by the fraction of seized shares retained by the protocol. The remaining
fee goes to the liquidator before costs.

The calculation uses each event’s share split and the Spoke oracle at its block. These estimates
reflect the value of allocated shares, without assuming cash realization or attributing all revenue
to ether.fi. Missing prices or shares leave the estimate unavailable. The **Liquidation** filter
shows cumulative **Est. protocol fees** for the selected period. The report checks that each
liquidation has event-block prices before publication. A small negative spread on a dust repayment
still contributes its actual protocol share.
[Liquidation implementation](https://github.com/etherfi-protocol/aave-v4/blob/5635234e2ec39205b9f4c7c699354f24f4c28016/src/spoke/libraries/LiquidationLogic.sol#L459-L482)

[Example block](https://optimistic.etherscan.io/block/160692606) ·
[Supply receipt](https://optimistic.etherscan.io/tx/0xa90e9e1a4cfdfee9fa38511e9597957fc4e800ba83a5d705a447898ea4328c73#eventlog)
·
[Liquidation receipt](https://optimistic.etherscan.io/tx/0xbd7d16b635f7e0ed99217f0623f51224da28e87e207ac7bf40ab20729cd2f265#eventlog)

## Live Safe lookup

Paste a full address in Positions to look it up on OP Mainnet. The lookup leaves aggregate totals,
the watchlist and saved labels unchanged. Partial searches use the full registry. Accounts with
Spoke activity or a current balance can open even if the ether.fi factory check returns false. They
appear as **External account**. Labelling and alerts require factory verification. Assets supplied
with collateral disabled appear under **Supplied** and are excluded from borrowing power.

Safe profiles check the latest block on page load, on manual refresh and every minute while visible.
The server verifies chain ID, block time and SafeFactory membership, then reads the position and
reserve prices at the same block through the Lens. The default endpoint is
`https://mainnet.optimism.io`. Override it with `OPTIMISM_RPC_URL` on the server. Recent blocks can
change before finalization. If an RPC call fails, any indexed Safe can display its most recent saved
position with the snapshot time. A price fallback is labeled separately.

The Safe's lending table uses Spoke logs filtered by indexed user, in batches of at most 10,000
blocks across the last 24 hours. The full local scan supplies older receipts for any indexed
address. The portable large-account history and original portfolio supply older receipts when the
local index is absent. To fill gaps, the server also checks receipts from recent wallet transactions
for matching Spoke events within 90 days. Multiple actions within a transaction have distinct log
indices. Missing coverage is flagged, and a hatched bar marks an interval without indexed data. The
Safe chart starts on **24h** when there is no extended capture. Volume adds the gross amounts across
the selected actions, so a withdrawal followed by a supply contributes both amounts.

## Safe history

**Estimated borrowing power** sums each enabled collateral balance at its reserve price multiplied
by its Product LTV. The bar shows debt as a share of the estimate and the dollars left or over the
limit. Rates are pinned to the
[published market parameters](https://etherfi.gitbook.io/etherfi/products/borrow/lending-market-parameters)
and the ether.fi app. Listed wrappers use the underlying rate, including USDT for USD₮0. The app can
change its limits or apply further constraints. The gateway's `ltv()` reads the
[separate collateral factor used for liquidation](https://etherfi.gitbook.io/etherfi/products/borrow/borrowing-power-and-liquidation).

Three Optimism reserves required additional verification on 13 December 2026.

| Reserve         | Product LTV | Source                                                                                                                                                                                                                                                                                                           |
| --------------- | ----------: | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 24 · iPAXGy     |         63% | [Staked Gold](https://www.ether.fi/app/cash/assets/staked-gold) collateral tooltip. The [Optimism wrapper](https://github.com/etherfi-protocol/cash-v3/blob/c0553f13d6bb524c30e673621937058501f85221/scripts/zchf-usdt0-paxgy/ZchfUsdt0PaxgyProdConfig.sol) represents PAXGy. Ordinary PAXG has a separate rate. |
| 25 · ZCHF       |         75% | [Swiss Franc](https://www.ether.fi/app/cash/assets/frankencoin) collateral tooltip.                                                                                                                                                                                                                              |
| 29 · liquidDeFi |         64% | [Bold USD](https://www.ether.fi/app/cash/earn/liquid/bold?tab=overview) links to the reserve contract on Optimism. Its [published rate](https://etherfi.gitbook.io/etherfi/products/borrow/lending-market-parameters) appears under liquidBold.                                                                  |

When a price or Product LTV is missing, the detail page identifies the affected assets and withholds
the estimate. The snapshot build checks each reserve's ID, symbol and token address against
`lib/exposure.ts` and verifies that every borrower has a complete estimate. Recheck rates against
ether.fi when refreshing the snapshot. Use zero only for a confirmed exclusion.

**Position health** uses the same 0–100 scale on Positions and Safe details. Each point represents a
1% fall across all collateral prices with debt held fixed. A score of 25 means an estimated 25% fall
would bring the health factor to 1.00. The score is `max(0, 100 × (1 − 1 / HF))`. Sorting, status
badges, risk bands and alerts use the unrounded on-chain factor. Safes with no current debt show a
dash in the table and a debt history on the detail page when available.

**All** shows the full available daily history, up to 90 days. Large Safes use the daily scan
history. A Safe outside both sets requests seven daily readings and the current position. Gaps
indicate missing health factors or intervals without borrowing. Hover or use the arrow keys to
inspect readings. Daily samples can miss changes within a day.

Switch **Lending activity** between a chart and a table using the same action filter. With the full
index installed the table shows receipts since deployment, with 10 rows per page and amount sorting
applied to all matching receipts before pagination. The chart has its own time window.

## Safe wallet transactions

The final section on a Safe detail page shows up to 15 recent Optimism transactions, 10 per page. It
groups Blockscout's address calls, relevant internal calls, ETH movements, and ERC-20 transfers by
transaction hash. Filter by direction and expand a transaction for its transfers and full hash.
Values use the Safe profile’s reserve prices for recognized tokens. For a repayment funded by a
withdrawal, Change shows the net token movement and Value counts the repaid amount once. Expand the
row for the separate transfer amounts. OP Etherscan opens the full transaction history.

## Notifications

Choose **Watch Safe** and enter three or more characters to search the registry by address or label.
Select the matching address to set up alerts. Open **Watchlist** on Notifications to edit or remove
a watch in a dialog. Closing the dialog preserves the feed filters and scroll position. The scan
checks all Spoke logs for large movements and liquidations. Full-market snapshots add health
crossings and balance drops. Older daily observations cover the 1,724 Safes in Trends. The top bar
shows the number of registered Safes and the feed window. Use **Event size** for the dollar
threshold. Filter by event type, label, address, transaction hash or watchlist. Each small histogram
shows the number of matches per interval, scaled to its own peak. The full 90 days use three-day
intervals. Event rows link to the transaction or observation block and the Safe profile.

- Supplies, withdrawals, borrows and repayments start at $25,000 per Safe, transaction and action.
  **All events** also includes liquidations of any size and health crossings. A dollar minimum
  filters the actual USD value of each movement or the decrease from peak to remaining balance. It
  excludes health-only changes and unpriced transactions.
- A balance drop requires an observation of at least $100,000 followed by a reading below $10,000 in
  the same window. Debt and collateral are tracked separately. Another drop requires a new
  qualifying high. A drop in debt can reflect repayment. It does not establish that a customer left.
- Health risk flags downward crossings below 1.10 or 1.00 between consecutive snapshots. Missing
  data and periods without debt are skipped. These observations identify the first sampled change,
  which can differ from the time of a transaction.

A numeric minimum applies to priced liquidations as well as ordinary transfers. Select **All
events** to include all liquidation sizes, unpriced movements and health-only changes. Telegram
watch rules run independently of this display filter.
