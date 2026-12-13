# ether.fi Borrow Monitor · safe-dash

A read-only Optimism dashboard for ether.fi lending operations. Start with the Safes closest to liquidation, inspect their positions, and trace changes to transaction receipts. Support can use the same detail view with a member's Safe address.

## Quick start

Use Node.js 22.x (22.18 or newer) and pnpm 9.15.3.

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open [localhost:3000](http://localhost:3000). The bundled Optimism capture works immediately. Use the sidebar to switch between **Positions**, **Analytics** and **Notifications**. Use **⌘F** (Windows and Linux **Ctrl+F**) or the search bar to open an account by address, find a saved label or #group, jump to a page, or apply a filter. The header button collapses the sidebar. Hover or tab into the icon rail to reveal its labels.

```sh
pnpm check
pnpm test
pnpm build
```

## Vercel

Import [loremipsum000/safe-dash](https://github.com/loremipsum000/safe-dash) from the repository root with the Next.js preset. The checked-in Vercel configuration runs `pnpm build:vercel`. The bundled dashboard needs no secrets. Individual account pages can still request current on-chain balances and wallet activity from public endpoints. Set `OPTIMISM_RPC_URL` as a server environment variable for a dedicated provider.

To reproduce the hosted version in a clean checkout, run `pnpm install --frozen-lockfile`, `pnpm build:vercel`, then `SNAPSHOT_MODE=1 pnpm start`. For development with the same data, use `SNAPSHOT_MODE=1 pnpm dev`.

- **Market snapshot** keeps the full Safe registry, aggregate chart and Accounts directory. The Activity table and its CSV cover the last 24 hours of the capture, marked in the Action column. The chart can still show the full period.
- **Public labels** come from the optional production variable `MONITOR_DEFAULT_LABELS`. It holds a base64url-encoded label book produced by `encodeLabels(readLabelBook())` from the local label database. Every visitor can see and export these names and addresses. Review the labels before publishing. Update this variable and redeploy to change the defaults.
- **Personal edits and watches** are saved in two browser-specific HTTP-only cookies, each limited to 3,000 encoded characters. Clearing site data restores the public labels and removes personal changes. Telegram delivery, continuous indexing and background refresh require the persistent local service described below.
- **Refreshing the snapshot** requires the full local index. Run `pnpm history`, `pnpm positions:all` and `pnpm snapshot:receipts` locally. Copy the completed public snapshots together into the release checkout. The build checks that receipt counts by action agree with the chart at the same block.
- Keep environment files, private SQLite databases and the raw log archive outside the release. Use the clean checkout for deploys. The live local service shares preferences across its users and is intended for trusted access.

## Data in the bundled capture

**Positions** opens on the latest complete Optimism SafeFactory snapshot in `data/positions.db`. The first full scan covered 642,294 deployments at finalized block 160,748,798 on 12 December 2026. Of these, 113,187 had balances and 10,629 had debt. Newer snapshots replace those figures. Analytics also includes Spoke participants outside the factory. They retain their lending history and are excluded from Safe totals.

Positions groups each Safe by its use of this Optimism lending market. **Borrowers** have outstanding debt. **Supply only** Safes have assets supplied without debt. **Exited** Safes have past lending events and no remaining balances. **Idle** Safes have no indexed lending activity or open balances. These groups describe addresses at the published block. A Safe can still be active elsewhere. Choosing a group with no balance clears any incompatible size or chart filter.

In local mode the header ring fills over the five minutes between scheduled checks. Hover or focus it to see the snapshot in local time, its OP block and update status. The network height can be ahead of the finalized data. The Analytics header shows the indexed range for its own report.

### Safe exports

Set filters in **Positions**, **Accounts**, **Activity**, **Trends** or **Notifications** and select **Export**. The CSV includes all matching verified Safe addresses across every page. External accounts are excluded. Each address has its own row, including its saved label if present. Treat the download as private if your labels contain personal information.

- **Positions** combines lending group, address or label, health band or asset, and minimum size. A Safe qualifies if either collateral or debt reaches the selected USD threshold. The file preserves the table sort and includes the measurement block and time.
- **Accounts** uses the period, action, scope and search. Choose **All deployed Safes** with all actions to include inactive deployments.
- **Activity** counts matching events by Safe for the selected period, action, address or label search and USD minimum. Hosted exports use the same 24-hour limit as the hosted table. **Notifications** groups matching alerts by Safe and includes the most recent event and time.
- **Trends** exports balances and changes for the selected window and filters within the tracked large-account cohort.

The server streams CSV in batches, escapes spreadsheet formula prefixes in labels and excludes the page number. A new finalized snapshot can arrive between viewing and downloading.

### All-time Analytics

All three tables have 30 rows per page. Select the magnifying glass just before the table filters to search by address or label. Press Escape to clear and close the search. Hover over the page controls for the filtered result count. Enter a page number and press Enter to jump directly to it. Analytics opens on **All**. The market history starts at Spoke deployment, OP Mainnet block 154,915,790 on 30 July 2026. The timestamp and block in the Analytics header identify the end of the published report. The directory includes every address with a supply, withdrawal, borrow, repayment or liquidation in the indexed interval, including closed positions. Addresses can represent multiple people and one person can have multiple addresses. This counts the Spoke event’s user, which can differ from the transaction sender. The active count excludes Safes that never used this Spoke.

- **Accounts** ranks addresses by gross dollar volume at closing reserve prices. Select a chart action to find addresses that performed it. The table keeps the other action totals for context. The $100K filter requires at least one of the four non-liquidation action totals to reach $100K in the selected period. Search by address or saved label. Every address opens its lending profile. A wallet icon identifies an account outside the ether.fi Safe registry.
- **All deployed Safes** in the account filter includes inactive addresses in factory order, newest first. It uses the Optimism factory’s `numContractsDeployed()` and `getDeployedAddresses(start, n)` at the report block. Search by full or partial address, or a saved label. Enter a page number in the pagination control and press Enter to jump through large results. Changing to an action filters the list to verified Safes active in that action. This selection affects the table and export. The chart and volume totals still describe Spoke activity.
- The archive includes `data/factory.db`. Run `node scripts/factory.ts` to build it from scratch if absent. After the initial receipt backfill, the five-minute job checks the previous deployment and both block hashes before appending new addresses. The footer shows the last complete factory block. Live balances are fetched when you open a profile.
- **Activity** uses the local indexed receipts for the same action and period. The source archive includes the all-time chart and directory in `data/market-history.db`. The 2.9 GB transaction index stays local. On a fresh installation run `pnpm history` to populate complete receipt pages and per-address lending history.
- **Trends** retains the separate 90-day balance study. Its date and period controls apply to that table alone. Existing `/whales` links redirect there.

After the initial `pnpm history` backfill, the running server checks for a newer finalized block every five minutes. It verifies the deployment and previous head hashes, fetches new logs, and checks SafeFactory membership for newly active addresses. Other addresses keep their last verification. Cached token quantities are repriced at the new closing block. Liquidation fees use prices from each liquidation block. The chart and directory publish together after their event counts and dollar amounts agree. Optimism finality can lag the network block, so some checks will leave the timestamp unchanged.

The same job updates balances and activity for the last Trends selection. It reads the exact start of each available window and the latest finalized balances, reusing daily samples in between. Run `pnpm scan` to select the cohort again. The original scan stays available offline. Automatic updates start on the first dashboard visit, continue while the server is running and keep the last complete report if an update fails. Jobs share a lease across tabs and processes. A clean install without the local receipt index keeps the bundled Analytics report until the initial backfill completes.

For a manual rebuild use `pnpm history` with an archive-capable OP Mainnet RPC. Reuse the same finalized head with `SCAN_END` to resume verification after interruption. If pricing stops, rerun `node scripts/price-liquidations.ts` and then `node scripts/market-report.ts`. Completed blocks remain cached.

### Collateral trends

The separate 90-day balance scan covers **6,616,382** lending logs from **104,765** active addresses between Optimism blocks 156,830,474 and 160,718,473 inclusive, ending 12 Dec 2026 at 00:35:23 UTC. The dashboard screens by action volume, liquidation and existing portfolio membership. It verified 7,303 of 7,305 candidate addresses with the ether.fi SafeFactory.

- The daily series covers 1,724 verified Safes. Each had $100K or more in closing collateral, closing debt or at least one of the four 90-day gross activity totals. This keeps closed positions in the analysis. It can miss inactive holders and low-turnover accounts outside the tracked group. A Safe address does not necessarily represent one customer.
- Select a trend to compare daily collateral and debt. **Below $10K** lists Safes whose collateral reached $100K within the period and finished below $10K. Other views measure the change from the first reading. Select a volume card to rank accounts by that action. The scope, search, period, page and sort are saved in the URL.
- Activity uses closing reserve prices. Gross supply and withdrawal can both include the same asset conversion. Balances use on-chain values from each sample block and can change with prices, interest and operations. Daily readings can miss intraday peaks.
- The package contains large-account history and a read-only public subset of 842,550 lending receipts. The full local address index is rebuildable.

### Refreshing collateral trends

Run `pnpm scan` with an archive-capable OP Mainnet RPC. It uses the public OP endpoint by default. A first run reads 90 days of Spoke logs, splits oversized ranges, filters candidates locally and batches up to 360 account calls per multicall. A full initial scan is a substantial download. Internal dashboard filtering uses local data. The most recent run used about 2.4 GB of working space in `data/discovery-v1/`.

The scan caches finalized ranges and daily account results, with the daily cutoff aligned to the previous run. A second run on the same day reuses that cutoff. Set `SCAN_DAYS` to an integer from 1 to 90 to shorten the window or `SCAN_END` to a specific finalized block. A short run replaces the expanded report with its shorter window. Rerunning after an interruption reuses completed ranges. The monitor can extend the notification feed between daily refreshes. The live Safe and wallet views also make external read requests.

The address index publishes a complete window only after all of its slices are available. The aggregate report and portable receipt database each publish by atomic rename. The portable database is generated from public Safe activity alone. Keep the separate runtime label, alert and monitor databases private.

### Positions and risk

The first dashboard visit starts the background jobs. Keep `pnpm dev` or `pnpm start` running. The server continues after the tab closes. Open the dashboard once after restarting the server.

- **Positions** uses the latest common finalized block of the factory and Spoke indices. The initial scan reads every deployment, using the Lens for all historical lending accounts and checking balances for the remaining Safes in batches. Subsequent scans recheck those participants, any other funded Safes and new deployments. A previously empty Safe enters the active set on its first indexed lending event. The server validates the block hash, deployment count, batch membership and reserve reads before publishing the replacement database. Interrupted batches resume from disk. A failure leaves the last complete report visible.
- **Fresh installations** include the full registry and its latest published positions. Run `pnpm history` once with an archive-capable `OPTIMISM_RPC_URL` to build the local receipt index and enable five-minute finalized market checks. Use `pnpm positions:all` after that backfill to build a missing registry or positions database. Full scans make many batched RPC calls. The ring marks the check schedule. Actual publication depends on finality and completion of the scan.
- **Positions** opens in risk order. Hover over a Safe address or tab to its bookmark to add or edit a label. Sort, search by address or label, filter by health or asset, and jump to a page. The server filters the full registry before returning 30 rows. The KPI cards, chart totals and table share one block. The market series grows from observed snapshots, with recent readings over 24 hours and longer comparisons as daily data accumulates.
- **KPI history** uses the actual time between finalized snapshots. The header shows the observed UTC interval. The cards use up to 24 hours of recent readings, with longer windows available as history accumulates. The dot follows the curve while the tooltip shows the nearest recorded snapshot. Focus the chart and use the arrow keys to move between readings. Hover or focus a card label for context. Debt concentration ranks the ten largest borrowers separately at each reading.

Hover over an asset row or donut slice to see its share. The five largest assets have their own slices. Scroll the asset list to see all balances, or select the combined slice to jump past the top five. Select a health band, slice or asset to narrow the positions table. Select it again to clear the filter. Assets marked **Supply only** are excluded from collateral exposure.

On a Safe, collateral rows show each asset’s share of active collateral. Token links use CoinGecko when available and identify underlying markets for wrappers. Other tokens link to a matching GeckoTerminal market or the exact Optimism contract.

Choose **Add label** on any factory-verified Safe to save a searchable name in `data/labels.sqlite`. Anyone with access to this instance can view and edit labels. Use an internal access boundary before sharing the app. Names must be unique after normalization, ignoring case and repeated spaces. Use the folder button beside **Labels** to group several names, or choose a group while editing one name. Leave the group empty to ungroup. Use a row’s pin to move it to **Pinned**. Unpinning returns it to its original group or to the individual labels. The collapsed list and the icon rail show up to five recent pins. The expanded list scrolls after ten rows. Group expansion is saved in this browser.

### Activity and fees

Activity and Notifications mark event sizes starting at 🦐 $1K, 🐟 $10K, 🐬 $30K, 🦈 $100K, 🐋 $300K and 🐳 $1M. Each lower bound is inclusive. Smaller and unpriced events have no marker. Hover for the dollar value and range. Lending receipts use the primary amount at the displayed reserve prices. For liquidations this is the debt repaid. Grouped notifications use the action total, and balance drops use the decline from peak. Individual account tables omit the markers.

In **All**, **Gross volume** adds supplies, withdrawals, borrows, repayments and liquidations. **Net deposits** subtracts withdrawals from supplies at the same snapshot prices. Positive values indicate net inflows and negative values indicate net outflows. Both figures follow the selected period. Hover over a bar to see that interval's breakdown.

The **Volume** chart values token amounts at the snapshot's reserve prices. Analytics opens on **All** with the market history installed. The first daily bar starts at deployment and can be shorter than 24 hours. Each timeframe ends at the snapshot. **24h** uses 24 one-hour bars. **7D**, **30D** and **90D** use one 24-hour bar per day. Each tick labels the end of its interval. A shorter capture shows its available coverage. Hover or focus a bar for its UTC interval and action breakdown. The **Largest tx** links open the largest priced transaction for each action on OP Etherscan. Logs of the same kind in one transaction are added together. The Safe column links every participating position for that action in the leading transaction. Liquidations include profile links for every distinct affected Safe in the interval. Click or tap a bar to pin its details. Click again, click outside or press Escape to dismiss. Only the period and action controls filter the receipt list.

Select **Amount** to sort all matching receipts by token quantity, largest first, then smallest first. A third click restores newest first. For liquidations, the chart and amount sort both use the debt repaid.

Hover or focus a liquidation bar or the information icon beside a receipt. Gross fees are the value of collateral seized less the value of debt repaid. Estimated protocol revenue is the seized collateral value multiplied by the fraction of seized shares retained by the protocol. The remaining fee goes to the liquidator before costs. The calculation uses each event’s share split and the Spoke oracle at its block. These estimates reflect the value of allocated shares, without assuming cash realization or attributing all revenue to ether.fi. Missing prices or shares leave the estimate unavailable. The **Liquidation** filter shows cumulative **Est. protocol fees** for the selected period. The report checks that each liquidation has event-block prices before publication. A small negative spread on a dust repayment still contributes its actual protocol share. [Liquidation implementation](https://github.com/etherfi-protocol/aave-v4/blob/5635234e2ec39205b9f4c7c699354f24f4c28016/src/spoke/libraries/LiquidationLogic.sol#L459-L482)

[Snapshot block](https://optimistic.etherscan.io/block/160692606) · [Supply receipt](https://optimistic.etherscan.io/tx/0xa90e9e1a4cfdfee9fa38511e9597957fc4e800ba83a5d705a447898ea4328c73#eventlog) · [Liquidation receipt](https://optimistic.etherscan.io/tx/0xbd7d16b635f7e0ed99217f0623f51224da28e87e207ac7bf40ab20729cd2f265#eventlog)

## Optional supplemental account history

Copy `.env.example` to `.env.local` and set `OPTIMISM_RPC_URL` to an Optimism Mainnet HTTPS endpoint.

```sh
pnpm sync --hours 24
```

The sync reads the finalized block, indexes the five Spoke event types, verifies Safe ownership, and batches account snapshots at that block. It uses Blockscout's OP log index by default. Set `OPTIMISM_LOG_URL` and, where applicable, `OPTIMISM_BLOCKSCOUT_API_KEY` for another indexed endpoint. Use `--log-source rpc` when your RPC supports the required historical ranges. An Alchemy free-tier endpoint works for state reads and documents a 10-block limit for OP log queries. [Optimism RPC](https://docs.optimism.io/op-mainnet/network-information/connecting-to-op) · [Blockscout logs](https://docs.blockscout.com/devs/apis/rpc/logs) · [Alchemy limits](https://www.alchemy.com/docs/chains/op-mainnet/op-mainnet-api-endpoints/eth-get-logs)

Increase `--hours` up to `2160` for a wider activity window. Add `--full-discovery` to discover borrowers from deployment block 154,915,790, including addresses with debt and no recent activity. This is a separate, longer backfill. The default discovery scope uses the indexed window. SQLite cursors and unique transaction/log indices let a rerun resume completed ranges. A prior capture stays visible until a refresh publishes. The header tooltip shows the capture block and timestamp.

Add `--history` to the sync command to collect the previous 90 daily and 24 hourly observations of the indexed accounts. The 24-hour observation is reused across both series. This uses additional historical RPC reads, verifies the timestamps and fails before publishing if any interval is incomplete. The observations apply only to the indexed accounts.

The sync writes `data/monitor.sqlite` for supplemental account history. The Positions dashboard always uses the full registry snapshot.

## Live Safe lookup

Paste a full address in Positions to look it up on OP Mainnet. The lookup leaves aggregate totals, the watchlist and saved labels unchanged. Partial searches use the full registry. Accounts with Spoke activity or a current balance can open even if the ether.fi factory check returns false. They appear as **External account**. Labelling and alerts require factory verification. Assets supplied with collateral disabled appear under **Supplied** and are excluded from borrowing power.

Safe profiles check the latest block on page load, on manual refresh and every minute while visible. The server verifies chain ID, block time and SafeFactory membership, then reads the position and reserve prices at the same block through the Lens. The default endpoint is `https://mainnet.optimism.io`. Override it with `OPTIMISM_RPC_URL` on the server. Recent blocks can change before finalization. If an RPC call fails, any indexed Safe can display its most recent saved position with the snapshot time. A price fallback is labeled separately.

The Safe's lending table uses Spoke logs filtered by indexed user, in batches of at most 10,000 blocks across the last 24 hours. The full local scan supplies older receipts for any indexed address. The portable large-account history and original portfolio supply older receipts when the local index is absent. To fill gaps, the server also checks receipts from recent wallet transactions for matching Spoke events within 90 days. Multiple actions within a transaction have distinct log indices. Missing coverage is flagged, and a hatched bar marks an interval without indexed data. The Safe chart starts on **24h** when there is no extended capture. Volume adds the gross amounts across the selected actions, so a withdrawal followed by a supply contributes both amounts.

## Safe history

**Estimated borrowing power** sums each enabled collateral balance at its reserve price multiplied by its [published Product LTV](https://etherfi.gitbook.io/etherfi/products/borrow/lending-market-parameters) from 27 August 2026. Listed wrappers use the equivalent underlying rate, including USDT for USD₮0. Unknown assets or missing prices leave the estimate unavailable. The bar shows debt as a share of the estimate and the dollars left or over the limit. Product limits can change and the app can apply further constraints. [Liquidation uses a separate collateral factor](https://etherfi.gitbook.io/etherfi/products/borrow/borrowing-power-and-liquidation).

**Position health** uses the same 0–100 scale on Positions and Safe details. Each point represents a 1% fall across all collateral prices with debt held fixed. A score of 25 means an estimated 25% fall would bring the health factor to 1.00. The score is `max(0, 100 × (1 − 1 / HF))`. Sorting, status badges, risk bands and alerts use the unrounded on-chain factor. Safes with no current debt show a dash in the table and a debt history on the detail page when available.

**All** shows the full available daily history, up to 90 days. Large Safes use the daily scan history. A Safe outside both sets requests seven daily readings and the current position. Gaps indicate missing health factors or intervals without borrowing. Hover or use the arrow keys to inspect readings. Daily samples can miss changes within a day.

Switch **Lending activity** between a chart and a table using the same action filter. With the full index installed the table shows receipts since deployment, with 10 rows per page and amount sorting applied to all matching receipts before pagination. The chart has its own time window.

## Safe wallet transactions

The final section on a Safe detail page shows up to 15 recent Optimism transactions, 10 per page. It groups Blockscout's address calls, relevant internal calls, ETH movements, and ERC-20 transfers by transaction hash. Filter by direction and expand a transaction for its transfers and full hash. Values use the Safe profile’s reserve prices for recognized tokens. For a repayment funded by a withdrawal, Change shows the net token movement and Value counts the repaid amount once. Expand the row for the separate transfer amounts. OP Etherscan opens the full transaction history.

## Notifications

Choose **Watch Safe** and enter three or more characters to search the registry by address or label. Select the matching address to set up alerts. Open **Watchlist** on Notifications to edit or remove a watch in a dialog. Closing the dialog preserves the feed filters and scroll position. The scan checks all Spoke logs for large movements and liquidations. Full-market snapshots add health crossings and balance drops. Older daily observations cover the 1,724 Safes in Trends. The top bar shows the number of registered Safes and the feed window. Use **Event size** for the dollar threshold. Filter by event type, label, address, transaction hash or watchlist. Each small histogram shows the number of matches per interval, scaled to its own peak. The full 90 days use three-day intervals. Event rows link to the transaction or observation block and the Safe profile.

- Supplies, withdrawals, borrows and repayments start at $25,000 per Safe, transaction and action. **All events** also includes liquidations of any size and health crossings. A dollar minimum filters the actual USD value of each movement or the decrease from peak to remaining balance. It excludes health-only changes and unpriced transactions.
- A balance drop requires an observation of at least $100,000 followed by a reading below $10,000 in the same window. Debt and collateral are tracked separately. Another drop requires a new qualifying high. A drop in debt can reflect repayment. It does not establish that a customer left.
- Health risk flags downward crossings below 1.10 or 1.00 between consecutive snapshots. Missing data and periods without debt are skipped. These observations identify the first sampled change, which can differ from the time of a transaction.

The bundled data works offline. While the app server is running, the dashboard starts a background check every minute. With the app stopped, use `pnpm monitor` to run a standalone worker or `pnpm monitor --once` for one catch-up scan. The worker polls finalized Optimism logs every minute, samples positions daily at the capture's UTC time, and stores matching transactions, readings and a resumable cursor in `data/signals.sqlite`. It validates the chain and block hash before resuming and commits each batch atomically. Set `MONITOR_BATCH_BLOCKS` to fit the RPC range limit (default 1500). The feed refreshes every minute while visible and shows the latest covered timestamp. If the worker stops, the last completed scan remains available. This worker runs independently of the five-minute Positions updates and the Analytics history scan. Individual Safe profiles refresh independently. Run the daily scan to update the large-account selection and reference prices. The monitor sends no external messages.

## Telegram watchlist

On **Notifications**, select **Watch Safe** and select which events should notify the team. The watchlist supports supplies, liquidations, borrows, repayments, withdrawals, and downward crossings of the 1.10 and 1.00 health-factor thresholds.

Set `OPTIMISM_RPC_URL`, `TELEGRAM_BOT_TOKEN`, and `TELEGRAM_CHAT_ID` in `.env.local`, then start the worker with `pnpm alerts`. It polls Optimism every 12 seconds and waits for six block confirmations. Keep the worker running for delivery while the dashboard is closed.

## Design and data decisions

- **Risk first.** Positions open closest to the 1.00 threshold. The 1.10 band is a triage choice. Classification uses the raw health factor before formatting, and zero debt has its own state.
- **Activity as evidence.** Count Spoke events once and link each retained receipt back to its log. The table rounds token amounts to at most two decimal places. Positive amounts below 0.01 display as <0.01. Hover for the exact amount. Sorting and calculations retain the original units.
- **One snapshot block.** Collateral uses the Spoke's 26-decimal value, debt uses its 53-decimal ray value, and HF uses 18 decimals. A failed full-market read stops publication until it succeeds.
- **Dark interface.** Locally hosted Geist, tabular figures and alignment-aware sort indicators keep numbers easy to compare. Amber and red carry risk alongside text labels.

Action icons use `@loremipsum000/iconography`, whose artwork is adapted from [coolicons v4.1](https://github.com/krystonschwarze/coolicons/releases/tag/v4.1) by Kryston Schwarze under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

[ether.fi Borrow docs](https://etherfi.gitbook.io/etherfi/products/borrow) · [Cash v3 contracts](https://github.com/etherfi-protocol/cash-v3) · [Deployed Spoke interface](https://github.com/etherfi-protocol/aave-v4/blob/5635234e2ec39205b9f4c7c699354f24f4c28016/src/spoke/interfaces/ISpoke.sol) · [Brand reference](https://www.ether.fi/)
