"use client";

import { useSearchParams } from "next/navigation";
import { AnalyticsTabs } from "../components/analytics-tabs";
import "./accounts.css";

export default function LoadingAnalytics() {
  const params = useSearchParams();
  const view = params.get("view");
  return (
    <>
      <div className="page-heading market-heading">
        <h1>Analytics</h1>
        <span className="loading-block" aria-hidden="true" />
        <p className="activity-count loading-block" aria-hidden="true" />
      </div>
      <div className="panel activity-panel chart-placeholder" aria-hidden="true">
        <div className="panel-heading activity-heading">
          <div className="activity-metrics">
            <i className="loading-block" />
            <i className="loading-block" />
          </div>
          <div className="loading-block" />
        </div>
        <div className="activity-toolbar">
          <div className="activity-filters">
            {[44, 80, 84, 76, 100, 100].map((width, i) => (
              <i key={i} className="loading-block" style={{ width }} />
            ))}
          </div>
        </div>
        <div className="chart">
          <div className="chart-body">
            <div className="chart-columns">
              <div className="grid-lines">
                {Array.from({ length: 5 }, (_, i) => (
                  <div key={i} className="chart-rule" />
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
      <div className="analytics-results">
        <AnalyticsTabs
          loading
          current={view === "balances" || view === "transactions" ? view : "accounts"}
          kind={params.get("kind") ?? "all"}
          range={params.get("range") ?? "All"}
        />
      </div>
    </>
  );
}
