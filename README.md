# ether.fi Borrow Monitor · safe-dash

A read-only Optimism dashboard for ether.fi lending operations. Start with the Safes closest to
liquidation, inspect their positions, and trace changes to transaction receipts. Support can use the
same detail view with a member's Safe address.

## Run the dashboard

Use Node.js 22.x from 22.18 onward and pnpm 9.15.3. These commands open the bundled snapshot with
indexing disabled.

```sh
pnpm install --frozen-lockfile
SNAPSHOT_MODE=1 pnpm dev
```

Open [127.0.0.1:3000](http://127.0.0.1:3000). The bundled Optimism capture works immediately. Use
the sidebar to switch between **Positions**, **Analytics** and **Notifications**. Use **⌘F**
(Windows and Linux **Ctrl+F**) or the search bar to open an account by address, find a saved label
or #group, jump to a page, or apply a filter. The header button collapses the sidebar. Hover or tab
into the icon rail to reveal its labels.

## What's in this release

**Positions** opens on the latest complete Optimism SafeFactory snapshot in `data/positions.db`. The
bundled capture holds 642,574 deployments through block 160,756,415 (12 December 2026). Of these,
113,291 carry balances and 10,631 carry debt. Analytics also includes Spoke participants outside the
factory. They retain their lending history and are excluded from Safe totals.

The Analytics chart spans the indexed market history. On the hosted snapshot, the transactions table
and its CSV cover the final 24 hours. Individual Safe profiles can request live data. Check the
timestamp in each view before comparing values.

## Choose a mode

| Workflow         | Commands                                              | Preferences and updates                                                        |
| ---------------- | ----------------------------------------------------- | ------------------------------------------------------------------------------ |
| Snapshot preview | `pnpm build:vercel` then `SNAPSHOT_MODE=1 pnpm start` | Browser-specific labels and watches. Background jobs disabled.                 |
| Local operator   | `pnpm dev` or `pnpm build` then `pnpm start`          | Shared local SQLite preferences. A visit over loopback can start refresh jobs. |

The default server listens on `127.0.0.1`. For writable access behind a private HTTPS proxy,
configure `OPERATOR_TOKEN` in advance. Use HTTP Basic with username `operator` and the token as
password. Keep the environment file and local databases private. See
[running the service](docs/operations.md) for deployment and worker instructions.

## Project guide

- [Data and calculations](docs/data-contract.md) covers filtering, balances, borrowing power, fees,
  exports and notifications.
- [Operations](docs/operations.md) covers Vercel, updating the snapshot, provider settings and
  Telegram delivery.
- [Architecture decisions](docs/architecture.md) explains the two data sources, fixed-point units
  and handling of incomplete data.
- [Contributing](CONTRIBUTING.md) lists the checks and test fixtures.
- [Audit follow-up](docs/audit-status.md) records the fixes, decisions and remaining work.

Action icons use `@loremipsum000/iconography`, whose artwork is adapted from
[coolicons v4.1](https://github.com/krystonschwarze/coolicons/releases/tag/v4.1) by Kryston Schwarze
under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

[ether.fi Borrow docs](https://etherfi.gitbook.io/etherfi/products/borrow) ·
[Cash v3 contracts](https://github.com/etherfi-protocol/cash-v3) ·
[Deployed Spoke interface](https://github.com/etherfi-protocol/aave-v4/blob/5635234e2ec39205b9f4c7c699354f24f4c28016/src/spoke/interfaces/ISpoke.sol)
· [Brand reference](https://www.ether.fi/)
