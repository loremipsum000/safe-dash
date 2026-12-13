# Running the service

Use a separate working directory for live indexing. A release contains only the public files in
[the snapshot manifest](../lib/snapshot-files.mjs).

## Writable server

`pnpm dev` and `pnpm start` bind to `127.0.0.1`. By default the operator service accepts loopback
hosts on this private listener. The Host header alone cannot authenticate a client behind a reverse
proxy.

Before forwarding traffic, set a private `OPERATOR_TOKEN` in the server environment and restart the
service. HTTP Basic uses `operator` as the username and the token as the password, including on
loopback when set. Terminate TLS at the proxy, preserve the original host and pass the Authorization
header. All authorized operators share the local labels, watchlist and workers.

A same-origin dashboard POST on loopback with `X-Dashboard: start` starts background work. Open the
dashboard locally once after each restart. A status GET only reads state. A remote host cannot
launch these jobs. Snapshot builds reject the start operation.

Set `SECURE_COOKIES=1` for HTTPS on loopback. Vercel and non-loopback hosts already use Secure
preference cookies. Set the option at build time as well to include HSTS on a self-hosted HTTPS
deployment.

## Vercel

Import [loremipsum000/safe-dash](https://github.com/loremipsum000/safe-dash) from the repository
root with the Next.js preset. The checked-in Vercel configuration runs `pnpm build:vercel`. The
bundled dashboard needs no secrets. Individual account pages can still request current on-chain
balances and wallet activity from public endpoints. Set `OPTIMISM_RPC_URL` as a server environment
variable for a dedicated provider.

To reproduce the hosted version in a clean checkout, run `pnpm install --frozen-lockfile`,
`pnpm build:vercel`, then `SNAPSHOT_MODE=1 pnpm start`. For development with the same data, use
`SNAPSHOT_MODE=1 pnpm dev`.

- **Market snapshot** keeps the full Safe registry, aggregate chart and Accounts directory. The
  Activity table and its CSV cover the last 24 hours of the capture, marked in the Action column.
  The chart can still show the full period.
- **Public labels** come from the optional production variable `MONITOR_DEFAULT_LABELS`. It holds a
  base64url-encoded label book produced by `encodeLabels(readLabelBook())` from the local label
  database. Every visitor can see and export these names and addresses. Review the labels before
  publishing. Update this variable and redeploy to change the defaults.
- **Personal edits and watches** are saved in two browser-specific HTTP-only cookies, each limited
  to 3,000 encoded characters. Clearing site data restores the public labels and removes personal
  changes. Telegram delivery, continuous indexing and background refresh require the persistent
  local service described below.
- **Refreshing the snapshot** requires the full local index. Run `pnpm history`,
  `pnpm positions:all` and `pnpm snapshot:receipts` locally. Copy the completed public snapshots
  together into the release checkout. The build checks that receipt counts by action agree with the
  chart at the same block.
- Keep environment files, private SQLite databases and the raw log archive outside the release. Use
  the clean checkout for deploys. The live local service shares preferences across its users and is
  intended for trusted access.

Choose the mode before building. A normal `pnpm build` produces the local operator build. Starting
it with `SNAPSHOT_MODE=1` is rejected. Rebuild with `pnpm build:vercel` for the snapshot. Its
deployment check verifies the public file list, block coverage, reserve mapping, borrower estimates
and daily receipt totals.

### Request limits

Each server instance limits live account requests to 15 per minute with eight concurrent reads.
Repeated reads share a result for 15 seconds. Search, pagination and receipt routes each allow 120
requests per minute. Exports allow 18 per minute. The limits use the Vercel client address in
production and a shared budget locally. A 429 includes a Retry-After header. For a strict limit
across multiple instances, configure a shared gateway.

## Local positions and market history

In writable mode, a dashboard visit over loopback starts the background jobs. Keep `pnpm dev` or
`pnpm start` running. The server continues after the tab closes. Open the dashboard once after
restarting the server.

- **Positions** uses the latest common finalized block of the factory and Spoke indices. The initial
  scan reads every deployment, using the Lens for all historical lending accounts and checking
  balances for the remaining Safes in batches. Subsequent scans recheck those participants, any
  other funded Safes and new deployments. A previously empty Safe enters the active set on its first
  indexed lending event. The server validates the block hash, deployment count, batch membership and
  reserve reads before publishing the replacement database. Interrupted batches resume from disk. A
  failure leaves the last complete report visible.
- **Fresh installations** include the full registry and its latest published positions. Run
  `pnpm history` once with an archive-capable `OPTIMISM_RPC_URL` to build the local receipt index
  and enable five-minute finalized market checks. Use `pnpm positions:all` after that backfill to
  build a missing registry or positions database. Full scans make many batched RPC calls. The ring
  marks the check schedule. Actual publication depends on finality and completion of the scan.

After the initial `pnpm history` backfill, the running server checks for a newer finalized block
every five minutes. It verifies the deployment and previous head hashes, fetches new logs, and
checks SafeFactory membership for newly active addresses. Other addresses keep their last
verification. Cached token quantities are repriced at the new closing block. Liquidation fees use
prices from each liquidation block. The chart and directory publish together after their event
counts and dollar amounts agree. Optimism finality can lag the network block, so some checks will
leave the timestamp unchanged.

The same job updates balances and activity for the last Trends selection. It reads the exact start
of each available window and the latest finalized balances, reusing daily samples in between. Run
`pnpm scan` to select the cohort again. The original scan stays available offline. Automatic updates
start on the first dashboard visit, continue while the server is running and keep the last complete
report if an update fails. Jobs share a lease across tabs and processes. A clean install without the
local receipt index keeps the bundled Analytics report until the initial backfill completes.

For a manual rebuild use `pnpm history` with an archive-capable OP Mainnet RPC. Reuse the same
finalized head with `SCAN_END` to resume verification after interruption. If pricing stops, rerun
`node scripts/price-liquidations.ts` and then `node scripts/market-report.ts`. Completed blocks
remain cached.

### Refreshing collateral trends

Run `pnpm scan` with an archive-capable OP Mainnet RPC. It uses the public OP endpoint by default. A
first run reads 90 days of Spoke logs, splits oversized ranges, filters candidates locally and
batches up to 360 account calls per multicall. A full initial scan is a substantial download.
Internal dashboard filtering uses local data. The most recent run used about 2.4 GB of working space
in `data/discovery-v1/`.

The scan caches finalized ranges and daily account results, with the daily cutoff aligned to the
previous run. A second run on the same day reuses that cutoff. Set `SCAN_DAYS` to an integer from 1
to 90 to shorten the window or `SCAN_END` to a specific finalized block. A short run replaces the
expanded report with its shorter window. Rerunning after an interruption reuses completed ranges.
The monitor can extend the notification feed between daily refreshes. The live Safe and wallet views
also make external read requests.

The address index publishes a complete window only after all of its slices are available. The
aggregate report and portable receipt database each publish by atomic rename. The portable database
is generated from public Safe activity alone. Keep the separate runtime label, alert and monitor
databases private.

When a period is entirely absent from the directory, the refresh reads the matching ledger to
rebuild flows. A missing ledger stops publication. An account with no activity in an otherwise
published period has zero flow.

## Optional supplemental account history

Copy `.env.example` to `.env.local` and set `OPTIMISM_RPC_URL` to an Optimism Mainnet HTTPS
endpoint.

```sh
pnpm sync --hours 24
```

The sync reads the finalized block, indexes the five Spoke event types, verifies Safe ownership, and
batches account snapshots at that block. It uses Blockscout's OP log index by default. Set
`OPTIMISM_LOG_URL` and, where applicable, `OPTIMISM_BLOCKSCOUT_API_KEY` for another indexed
endpoint. Use `--log-source rpc` when your RPC supports the required historical ranges. An Alchemy
free-tier endpoint works for state reads and documents a 10-block limit for OP log queries.
[Optimism RPC](https://docs.optimism.io/op-mainnet/network-information/connecting-to-op) ·
[Blockscout logs](https://docs.blockscout.com/devs/apis/rpc/logs) ·
[Alchemy limits](https://www.alchemy.com/docs/chains/op-mainnet/op-mainnet-api-endpoints/eth-get-logs)

Increase `--hours` up to `2160` for a wider activity window. Add `--full-discovery` to discover
borrowers from deployment block 154,915,790, including addresses with debt and no recent activity.
This is a separate, longer backfill. The default discovery scope uses the indexed window. SQLite
cursors and unique transaction/log indices let a rerun resume completed ranges. A prior capture
stays visible until a refresh publishes. The header tooltip shows the capture block and timestamp.

Add `--history` to the sync command to collect the previous 90 daily and 24 hourly observations of
the indexed accounts. The 24-hour observation is reused across both series. This uses additional
historical RPC reads, verifies the timestamps and fails before publishing if any interval is
incomplete. The observations apply only to the indexed accounts.

The sync writes `data/monitor.sqlite` for supplemental account history. The Positions dashboard
always uses the full registry snapshot.

## Notification monitor

The bundled feed works offline. Once started from the local dashboard, the writable service checks
for updates every minute. With the app stopped, use `pnpm monitor` to run a standalone worker or
`pnpm monitor --once` for one catch-up scan.

The worker polls finalized Optimism logs every minute, samples positions daily at the capture's UTC
time, and stores matching transactions, readings and a resumable cursor in `data/signals.sqlite`. It
validates the chain and block hash before resuming and commits each batch atomically. Set
`MONITOR_BATCH_BLOCKS` to fit the RPC range limit (default 1500).

The feed refreshes every minute while visible and shows the latest covered timestamp. If the worker
stops, the last completed scan remains available. This worker runs independently of the five-minute
Positions updates and the Analytics history scan. Individual Safe profiles refresh independently.
Run the daily scan to update the large-account selection and reference prices. The monitor sends no
external messages.

## Telegram watchlist

On **Notifications**, select **Watch Safe** and select which events should notify the team. The
watchlist supports supplies, liquidations, borrows, repayments, withdrawals, and downward crossings
of the 1.10 and 1.00 health-factor thresholds.

Set `OPTIMISM_RPC_URL`, `TELEGRAM_BOT_TOKEN`, and `TELEGRAM_CHAT_ID` in `.env.local`, then start the
worker with `pnpm alerts`. It polls Optimism every 12 seconds and waits for six block confirmations.
Keep the worker running for delivery while the dashboard is closed. Logs for the same Safe, action
and transaction produce one message with amounts grouped by asset. Liquidations show repaid debt and
seized collateral separately.

A health watch records the first reading silently. Later downward crossings trigger a notification.
During a chain reorganization the worker rewinds up to 60 blocks, removes unsent alerts from the
affected blocks and restores earlier health samples. Messages already delivered retain their IDs for
deduplication. The worker pauses delivery if it cannot verify its checkpoint.
