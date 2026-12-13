import { parseAddress } from "./domain.ts";
import type { Address } from "./types.ts";

// The wallet feed uses Blockscout's v2 schema. Only outbound links use Etherscan.
const walletApi = "https://explorer.optimism.io/api/v2";
type ExplorerRow = Record<string, unknown>;
type Direction = "in" | "out" | "self";
type Movement = {
  direction: Direction;
  amount: string;
  symbol: string;
  decimals: number;
  token: Address | null;
  counterparty: Address | null;
};

export type WalletTransaction = {
  hash: Address;
  timestamp: number;
  method: string | null;
  direction: Direction;
  counterparty: Address | null;
  failed: boolean;
  movements: Movement[];
};

const walletTransactionLimit = 15;

function object(value: unknown): ExplorerRow | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as ExplorerRow) : null;
}

function address(value: unknown): Address | null {
  const hash = object(value)?.hash;
  return typeof hash === "string" ? parseAddress(hash) : null;
}

function positiveAmount(value: unknown): value is string {
  return typeof value === "string" && /^\d{1,78}$/.test(value) && BigInt(value) > 0n;
}

async function explorerRows(
  safe: Address,
  path: string,
  signal?: AbortSignal,
): Promise<ExplorerRow[] | null> {
  try {
    const response = await fetch(`${walletApi}/addresses/${safe}/${path}`, {
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(11000)]) : AbortSignal.timeout(11000),
      cache: "no-store",
    });
    if (!response.ok) return null;
    const items: unknown = object(await response.json())?.items;
    return Array.isArray(items) ? items.map(object).filter((item) => item !== null) : null;
  } catch {
    return null;
  }
}

export async function readWalletActivity(safe: Address, signal?: AbortSignal) {
  const [direct, traces, transfers] = await Promise.all([
    explorerRows(safe, "transactions", signal),
    explorerRows(safe, "internal-transactions", signal),
    explorerRows(safe, "token-transfers?type=ERC-20", signal),
  ]);
  const transactions = new Map<Address, WalletTransaction>();
  const directNative = new Map<Address, Movement>();

  function record(row: ExplorerRow) {
    const hash = row.hash ?? row.transaction_hash;
    const timestamp = typeof row.timestamp === "string" ? Date.parse(row.timestamp) / 1000 : NaN;
    if (
      typeof hash !== "string" ||
      !/^0x[0-9a-f]{64}$/i.test(hash) ||
      !Number.isFinite(timestamp) ||
      !Number.isSafeInteger(row.block_number)
    )
      return null;
    const from = address(row.from);
    const to = address(row.to);
    if (from !== safe && to !== safe) return null;
    const key = hash.toLowerCase() as Address;
    const direction: Direction = from === safe ? (to === safe ? "self" : "out") : "in";
    const counterparty = direction === "out" ? to : direction === "in" ? from : null;
    const method =
      typeof row.method === "string" &&
      /^[a-z][a-z0-9_]{0,60}$/i.test(row.method) &&
      !row.method.startsWith("0x")
        ? row.method
        : null;
    const interaction: WalletTransaction = transactions.get(key) ?? {
      hash: key,
      timestamp,
      method,
      direction,
      counterparty,
      failed: false,
      movements: [],
    };
    interaction.method ??= method;
    transactions.set(key, interaction);
    return { interaction, direction, counterparty };
  }

  for (const row of direct ?? []) {
    const entry = record(row);
    if (!entry) continue;
    const { interaction, direction, counterparty } = entry;
    if (row.status === "error") {
      interaction.failed = true;
    } else if (positiveAmount(row.value)) {
      const movement: Movement = {
        direction,
        counterparty,
        amount: row.value,
        symbol: "ETH",
        decimals: 18,
        token: null,
      };
      interaction.movements.push(movement);
      directNative.set(interaction.hash, movement);
    }
  }
  for (const row of traces ?? []) {
    if (row.success === false || (address(row.from) !== safe && !positiveAmount(row.value))) continue;
    const entry = record(row);
    if (entry && positiveAmount(row.value)) {
      const directTransfer = directNative.get(entry.interaction.hash);
      if (
        row.index === 0 &&
        directTransfer?.direction === entry.direction &&
        directTransfer.counterparty === entry.counterparty &&
        directTransfer.amount === row.value
      )
        continue;
      entry.interaction.movements.push({
        direction: entry.direction,
        counterparty: entry.counterparty,
        amount: row.value,
        symbol: "ETH",
        decimals: 18,
        token: null,
      });
    }
  }
  for (const row of transfers ?? []) {
    const token = object(row.token);
    const total = object(row.total);
    const amount = total?.value;
    const decimals = Number(total?.decimals ?? token?.decimals ?? NaN);
    if (
      (row.token_type ?? token?.type) !== "ERC-20" ||
      !positiveAmount(amount) ||
      !Number.isInteger(decimals) ||
      decimals < 0 ||
      decimals > 255
    )
      continue;
    const entry = record(row);
    if (!entry) continue;
    const symbol =
      typeof token?.symbol === "string"
        ? token.symbol
            .replace(/[\p{Cc}\p{Cf}]/gu, "")
            .trim()
            .slice(0, 20)
        : "";
    const contract = typeof token?.address_hash === "string" ? parseAddress(token.address_hash) : null;
    entry.interaction.movements.push({
      direction: entry.direction,
      counterparty: entry.counterparty,
      amount,
      symbol: symbol || "Token",
      decimals,
      token: contract,
    });
  }

  return {
    transactions: [...transactions.values()]
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, walletTransactionLimit),
    unavailable: !direct && !traces && !transfers,
    partial: !direct || !traces || !transfers,
  };
}
