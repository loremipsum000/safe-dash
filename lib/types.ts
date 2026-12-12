export const activityKinds = ["supply", "borrow", "repay", "withdraw", "liquidation"] as const;
export type ActivityKind = (typeof activityKinds)[number];
export type Address = `0x${string}`;
export type ActivityCounts = Partial<Record<ActivityKind, number>>;

export type Reserve = {
  id: number;
  symbol: string;
  decimals: number;
  address: Address;
  price: string | null;
};

export type Balance = {
  reserveId: number;
  supplied: string;
  debt: string;
  collateral: boolean;
};

export type Position = {
  address: Address;
  healthFactor: string | null;
  collateral: string;
  debt: string;
  balances: Balance[] | null;
};

export type MarketEvent = {
  kind: ActivityKind;
  block: number;
  timestamp: number;
  logIndex: number;
  transaction: Address;
  safe: Address;
  reserveId: number;
  amount: string;
  liquidation?: {
    seizedShares: string;
    paidShares: string;
    debtPrice?: string;
    collateralPrice?: string;
  };
  collateral?: { reserveId: number; amount: string };
};

export type ReceiptSort = "newest" | "asc" | "desc";

export type ActivityReceiptQuery = {
  from: number;
  to: number;
  kind: ActivityKind | "all";
  page: number;
  sort?: ReceiptSort;
  min?: number;
};

export type ActivityReceiptPage = {
  events: MarketEvent[];
  total: number;
  page: number;
};

export type Coverage = {
  fromBlock: number;
  toBlock: number;
  from: number;
  to: number;
  kinds: ActivityKind[];
};

export type ActivitySlice = {
  start: number;
  counts: ActivityCounts;
  liquidatedSafes?: Address[];
  largest?: Partial<Record<ActivityKind, { transaction: Address; usd: string; safes?: Address[] }>>;
  usd?: Partial<Record<ActivityKind, string>>;
  fees?: { count: number; gross: string; revenue: string };
  pricedCounts?: ActivityCounts;
};

export type DailyPositions = {
  block: number;
  blockHash: Address;
  timestamp: number;
  positions: Position[];
};

export type Capture = {
  history?: DailyPositions[];
  hourlyHistory?: DailyPositions[];
  mode: "sample" | "indexed";
  block: number;
  blockHash: Address;
  timestamp: number;
  positions: Position[];
  missingPositions: Address[];
  reserves: Reserve[];
  recentReceipts: MarketEvent[];
  activitySafes?: Address[];
  shortSlices: ActivitySlice[];
  hourlySlices?: ActivitySlice[];
  dailySlices: ActivitySlice[];
  windows: Coverage[];
  discovery: { fromBlock: number; toBlock: number } | null;
};
