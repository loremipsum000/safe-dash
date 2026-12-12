"use client";

import { Fragment, useContext, useState } from "react";
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, ChevronDown, CircleAlert, CodeXml } from "lucide-react";
import {
  dateLabel,
  EXPLORER,
  formatTokens,
  formatUsd,
  shortAddress,
  timeLabel,
  usdValue,
} from "@/lib/domain";
import type { Address, Reserve } from "@/lib/types";
import type { WalletTransaction } from "@/lib/wallet-activity";
import { AssetIcon, EmptyState } from "./ui";
import { PageControls } from "./page-controls";
import { Labels } from "./safe-label";

const actionNames: Record<string, string> = {
  supplyToLend: "Supply to lending",
  withdrawV2: "Withdraw",
  spend: "Spend",
  repay: "Repay",
};
function describe(tx: WalletTransaction) {
  if (tx.failed) return "Failed transaction";
  if (tx.method && Object.hasOwn(actionNames, tx.method)) return actionNames[tx.method];
  if (tx.method && !["transfer", "transferFrom"].includes(tx.method)) {
    const words = tx.method.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ");
    return words[0].toUpperCase() + words.slice(1);
  }
  return tx.movements.length ? "Transfer" : "Contract call";
}
function counterparty(tx: WalletTransaction) {
  if (!tx.movements.length) return tx.counterparty;
  return new Set(tx.movements.map((m) => m.counterparty)).size === 1 ? tx.movements[0].counterparty : null;
}

export function WalletTable({
  transactions,
  partial,
  unavailable,
  safe,
  reserves,
}: {
  transactions: WalletTransaction[];
  partial: boolean;
  unavailable: boolean;
  safe: Address;
  reserves: Reserve[];
}) {
  const labels = useContext(Labels);
  const [filter, setFilter] = useState("all");
  const [requestedPage, setPage] = useState(0);
  const [open, setOpen] = useState<Address | null>(null);
  const index = new Map(reserves.map((r) => [r.address.toLowerCase(), r]));
  function transferValue(token: Address | null, amount: string) {
    const asset = token ? index.get(token) : undefined;
    return asset ? usdValue(amount, asset) : null;
  }
  const filtered = transactions.filter(
    (tx) => filter === "all" || tx.movements.some((m) => m.direction === filter),
  );
  const limit = 10;
  const page = Math.max(0, Math.min(requestedPage, Math.ceil(filtered.length / limit) - 1));
  const visible = filtered.slice(page * limit, (page + 1) * limit);
  const addressLink = (address: Address | null) =>
    address ? (
      <a
        className="counterparty"
        title={address}
        href={EXPLORER + "/address/" + address}
        target="_blank"
        rel="noreferrer"
      >
        <span>
          {shortAddress(address, 4)}
          {labels[address] && <small className="label-tag">{labels[address]}</small>}
        </span>
        <ArrowUpRight size={12} />
      </a>
    ) : (
      "—"
    );
  return (
    <section className="panel wallet" aria-label="Wallet transactions">
      <div className="panel-heading">
        <h2>Wallet transactions</h2>
        <div className="segmented" role="group" aria-label="Wallet direction">
          {[
            ["all", "All"],
            ["in", "Received"],
            ["out", "Sent"],
          ].map(([key, title]) => (
            <button
              key={key}
              aria-pressed={filter === key}
              onClick={() => {
                setFilter(key);
                setPage(0);
                setOpen(null);
              }}
            >
              {title}
            </button>
          ))}
        </div>
        <a className="receipt-link" href={EXPLORER + "/address/" + safe} target="_blank" rel="noreferrer">
          Full history <ArrowUpRight size={13} />
        </a>
        <PageControls
          label="wallet transactions"
          page={page}
          count={filtered.length}
          size={limit}
          change={(n) => {
            setPage(n);
            setOpen(null);
          }}
        />
      </div>
      {partial && <p className="partial-wallet">Partial explorer data</p>}
      <div className="table-scroll">
        <table className="data-table wallet-table">
          <thead>
            <tr>
              <th>Action</th>
              <th>Counterparty</th>
              <th>Asset</th>
              <th className="numeric">Change</th>
              <th className="numeric" title="Estimated value at the displayed reserve prices">
                Value (USD)
              </th>
              <th>Time (UTC)</th>
              <th className="numeric">Transaction</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((tx) => {
              const expanded = open === tx.hash;
              const movement = tx.movements[0];
              const multi = tx.movements.length > 1;
              const flow = tx.failed ? "failed" : multi ? "mixed" : movement?.direction;
              const Icon =
                flow === "failed"
                  ? CircleAlert
                  : flow === "in"
                    ? ArrowDownLeft
                    : flow === "out"
                      ? ArrowUpRight
                      : flow
                        ? ArrowLeftRight
                        : CodeXml;
              const peer = counterparty(tx);
              const asset = movement?.token ? index.get(movement.token) : undefined;
              const native = movement && !movement.token && movement.symbol === "ETH";
              const symbol = asset?.symbol ?? movement?.symbol;
              const amount = movement ? formatTokens(movement.amount, asset ?? movement) : "";
              const value =
                movement && !multi && !tx.failed ? transferValue(movement.token, movement.amount) : null;
              const sign = flow === "in" ? "+" : flow === "out" ? "−" : "";
              return (
                <Fragment key={tx.hash}>
                  <tr className={expanded ? "expanded" : ""}>
                    <td>
                      <button
                        className="wallet-action"
                        aria-expanded={expanded}
                        onClick={() => setOpen(expanded ? null : tx.hash)}
                      >
                        <ChevronDown size={13} />
                        <span className={"flow " + flow}>
                          <Icon size={15} />
                        </span>
                        <span title={describe(tx)}>{describe(tx)}</span>
                      </button>
                    </td>
                    <td>{!peer && multi ? "Multiple" : addressLink(peer)}</td>
                    <td>
                      {multi ? (
                        tx.movements.length + " transfers"
                      ) : movement ? (
                        <span className="asset-symbol" title={movement.token ?? "Native ETH"}>
                          {asset ? (
                            <AssetIcon reserve={asset} />
                          ) : native ? (
                            <img className="asset-icon" src="/tokens/weth.webp" alt="" />
                          ) : (
                            <span className="asset-icon asset-icon-fallback">{symbol?.slice(0, 2)}</span>
                          )}
                          {symbol}
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td
                      className={"numeric movement " + flow}
                      title={
                        !multi && movement
                          ? sign +
                            formatTokens(movement.amount, asset ?? movement, (asset ?? movement).decimals)
                          : undefined
                      }
                    >
                      {multi ? "Details" : movement ? sign + amount.slice(0, -(symbol!.length + 1)) : "—"}
                    </td>
                    <td className="numeric">
                      <div className="sized-value">
                        {value === null || multi
                          ? "—"
                          : value > 0n && value < 10n ** 24n
                            ? "<$0.01"
                            : formatUsd(value, 26, 2)}
                      </div>
                    </td>
                    <td>
                      <time dateTime={new Date(tx.timestamp * 1000).toISOString()}>
                        {dateLabel(tx.timestamp)} <span>{timeLabel(tx.timestamp)}</span>
                      </time>
                    </td>
                    <td className="numeric">
                      <a
                        className="receipt-link"
                        href={EXPLORER + "/tx/" + tx.hash}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {shortAddress(tx.hash, 4)} <ArrowUpRight size={12} />
                      </a>
                    </td>
                  </tr>
                  {expanded && (
                    <tr className="wallet-detail">
                      <td colSpan={7}>
                        <div>
                          <b>{tx.failed ? "Failed" : tx.method || "Asset movement"}</b>
                          <span>{tx.hash}</span>
                        </div>
                        {tx.movements.map((m, i) => (
                          <div key={i}>
                            <span>
                              {m.direction === "in"
                                ? "Received from"
                                : m.direction === "out"
                                  ? "Sent to"
                                  : "Self transfer"}{" "}
                              {addressLink(m.counterparty)}
                            </span>
                            <span
                              title={formatTokens(
                                m.amount,
                                m.token ? (index.get(m.token) ?? m) : m,
                                m.decimals,
                              )}
                            >
                              {formatTokens(m.amount, m.token ? (index.get(m.token) ?? m) : m)}
                            </span>
                            <span>{m.token ? <>Token {addressLink(m.token)}</> : "Native asset"}</span>
                          </div>
                        ))}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {!visible.length && (
        <EmptyState title={unavailable ? "Wallet history is unavailable" : "No matching wallet transactions"}>
          {unavailable ? (
            "Open the explorer for this Safe."
          ) : filter === "all" ? (
            "No recent Optimism transfers or calls found."
          ) : (
            <button className="text-button" onClick={() => setFilter("all")}>
              Show all transactions
            </button>
          )}
        </EmptyState>
      )}
    </section>
  );
}
