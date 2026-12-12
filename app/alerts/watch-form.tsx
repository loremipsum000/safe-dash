"use client";

import { Labels } from "../components/safe-label";
import { useCensusPage } from "../components/census-page";
import { useActionState, useContext, useState } from "react";
import { alertRuleIds, alertRules, type AlertRule } from "@/lib/alert-rules";
import type { Address } from "@/lib/types";
import { saveWatch } from "./actions";

export function WatchForm({
  addresses,
  selected,
  rules,
  registryBlock,
}: {
  registryBlock?: number;
  addresses: Address[];
  selected: Address | null;
  rules: AlertRule[];
}) {
  const labels = useContext(Labels);
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const suggestions = useCensusPage(
    undefined,
    new URLSearchParams({ q }).toString(),
    q.length < 3 || q.length >= 42,
    registryBlock,
  );
  const options = new Set([
    ...(Object.keys(labels) as Address[]),
    ...addresses,
    ...(suggestions.result?.rows.map((p) => p.address) ?? []),
  ]);
  const [result, action, pending] = useActionState(saveWatch, null);
  return (
    <form className="watch-form" action={action}>
      <label className="watch-address" htmlFor="watch-safe">
        Safe address
        <input
          id="watch-safe"
          name="safe"
          type="text"
          list="watched-safe-options"
          defaultValue={selected ?? ""}
          autoComplete="off"
          spellCheck={false}
          onChange={(e) => setQuery(e.currentTarget.value)}
          placeholder="Search address or label"
          required
        />
        <datalist id="watched-safe-options">
          {[...options].map((address) => (
            <option value={address} label={labels[address]} key={address} />
          ))}
        </datalist>
      </label>
      <fieldset>
        <legend>Notify on</legend>
        {alertRuleIds.map((rule) => (
          <label className="watch-option" key={rule}>
            <input type="checkbox" name="rule" value={rule} defaultChecked={rules.includes(rule)} />
            {alertRules[rule]}
          </label>
        ))}
      </fieldset>
      <div className="watch-form-actions">
        <button className="button-primary" type="submit" disabled={pending}>
          {pending ? "Saving…" : "Save watch"}
        </button>
        {result && (
          <span
            className={result.error ? "watch-error" : "watch-success"}
            role={result.error ? "alert" : "status"}
          >
            {result.message}
          </span>
        )}
      </div>
    </form>
  );
}
