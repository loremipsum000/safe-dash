import type { AnalyticsView } from "./analytics-tabs";

const columns = {
  accounts: ["address-column", "", "", "", "", "", "", "events-column", "last-active-column"],
  balances: ["address-column", "trend-column", "", "", "", "", "", "", ""],
  transactions: [
    "event-action-column",
    "event-safe-column",
    "event-time-column",
    "",
    "event-transaction-column",
  ],
};

export function AnalyticsTableSkeleton({ view }: { view: AnalyticsView }) {
  const layout = columns[view];
  const events = view === "transactions";
  return (
    <section
      className="analytics-panel whales analytics-placeholder"
      data-view={view}
      aria-busy="true"
      aria-label="Loading table"
    >
      <div className="panel-heading analytics-toolbar" aria-hidden="true">
        <div className="analytics-search">
          <i className="loading-block" />
        </div>
        <div className="analytics-filters">
          <i className="loading-block" />
        </div>
        <div className="table-pages header-pages">
          <i className="loading-block" />
        </div>
      </div>
      <div className="table-scroll" aria-hidden="true">
        <table className={"data-table" + (events ? " event-table" : "")}>
          <colgroup>
            {layout.map((name, i) => (
              <col key={i} className={name} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {layout.map((_, i) => (
                <th key={i}>
                  <i className="loading-block" />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: 14 }, (_, row) => (
              <tr key={row}>
                {layout.map((_, i) => (
                  <td key={i}>
                    <i className="loading-block" style={{ width: 58 + ((row * 11 + i * 7) % 29) + "%" }} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
