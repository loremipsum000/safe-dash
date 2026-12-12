import { createPublicClient, decodeEventLog, erc20Abi, http, parseAbi, toEventSelector, type Hex } from "viem";
import { optimism } from "viem/chains";
import type { ActivityKind, Address, Balance, MarketEvent, Position, Reserve } from "./types.ts";

export const SPOKE = "0xdffcc3536d932eb51df51a7f5fa407c4270d5308";
export const FACTORY = "0xf4e147db314947fc1275a8cbb6cde48c510cd8cf";
export const LENS = "0x35ba1a778359421f2757154a35bd4881ace98c91";
export const GATEWAY = "0x01f8cdfb1694ea8fe4ed6c38a0fd78d1188e03f4";
export const DEPLOYMENT_BLOCK = 154_915_790;

const account = "struct UserAccountData { uint256 riskPremium; uint256 avgCollateralFactor; uint256 healthFactor; uint256 totalCollateralValue; uint256 totalDebtValueRay; uint256 activeCollateralCount; uint256 borrowCount; }";
export const spokeAbi = parseAbi([
  account,
  "function getUserAccountData(address user) view returns (UserAccountData)",
  "function getReserveCount() view returns (uint256)",
  "function getReserve(uint256 id) view returns (address underlying, address hub, uint16 assetId, uint8 decimals, uint24 collateralRisk, uint8 flags, uint32 dynamicConfigKey)",
  "function ORACLE() view returns (address)",
]);
const oracleAbi = parseAbi(["function getReservePrice(uint256 reserveId) view returns (uint256)"]);
const factoryAbi = parseAbi(["function isEtherFiSafe(address safeAddr) view returns (bool)"]);
const lensAbi = parseAbi([
  account,
  "struct UserReserveData { uint256 reserveId; address underlying; uint256 suppliedAssets; uint256 totalDebt; bool usingAsCollateral; bool borrowed; }",
  "struct ReserveData { uint256 reserveId; address underlying; uint8 decimals; string symbol; bool paused; bool frozen; bool borrowable; uint16 collateralFactorBps; uint256 suppliedAssets; uint256 totalDebt; uint256 drawnRateRay; uint16 liquidityFeeBps; uint256 price; }",
  "function getUserData(address spoke, address user) view returns (UserAccountData account, UserReserveData[] reserves)",
  "function getMarketData(address spoke) view returns (ReserveData[])",
]);
export const eventAbi = parseAbi([
  "struct PremiumDelta { int256 sharesDelta; int256 offsetRayDelta; uint256 restoredPremiumRay; }",
  "event Supply(uint256 indexed reserveId, address indexed caller, address indexed user, uint256 suppliedShares, uint256 suppliedAmount)",
  "event Borrow(uint256 indexed reserveId, address indexed caller, address indexed user, uint256 drawnShares, uint256 drawnAmount)",
  "event Repay(uint256 indexed reserveId, address indexed caller, address indexed user, uint256 drawnShares, uint256 totalAmountRepaid, PremiumDelta premiumDelta)",
  "event Withdraw(uint256 indexed reserveId, address indexed caller, address indexed user, uint256 withdrawnShares, uint256 withdrawnAmount)",
  "event LiquidationCall(uint256 indexed collateralReserveId, uint256 indexed debtReserveId, address indexed user, address liquidator, bool receiveShares, uint256 debtAmountRestored, uint256 drawnSharesLiquidated, PremiumDelta premiumDelta, uint256 collateralAmountRemoved, uint256 collateralSharesLiquidated, uint256 collateralSharesToLiquidator)",
]);

export const signatures: Record<ActivityKind, Hex> = {
  supply: toEventSelector(eventAbi[0]),
  borrow: toEventSelector(eventAbi[1]),
  repay: toEventSelector(eventAbi[2]),
  withdraw: toEventSelector(eventAbi[3]),
  liquidation: toEventSelector(eventAbi[4]),
};

export type WireLog = {
  address: Address;
  transactionHash: Hex;
  blockNumber: Hex;
  logIndex: Hex;
  topics: [Hex, ...Hex[]];
  data: Hex;
  timeStamp?: Hex;
  blockTimestamp?: Hex;
  removed?: boolean;
};
export type IndexedEvent = MarketEvent & { caller: Address | null };

export function decodeSpokeLog(log: WireLog, timestamp: number): IndexedEvent {
  if (log.address.toLowerCase() !== SPOKE || log.removed) throw new Error("Unexpected Spoke log.");
  const { eventName, args } = decodeEventLog({ abi: eventAbi, data: log.data, topics: log.topics });
  const common = {
    block: Number(log.blockNumber),
    timestamp,
    logIndex: Number(log.logIndex),
    transaction: log.transactionHash,
    safe: args.user.toLowerCase() as Address,
  };
  if (eventName === "LiquidationCall") {
    return {
      ...common,
      caller: null,
      kind: "liquidation",
      reserveId: Number(args.debtReserveId),
      amount: args.debtAmountRestored.toString(),
      liquidation: {
        seizedShares: args.collateralSharesLiquidated.toString(),
        paidShares: args.collateralSharesToLiquidator.toString(),
      },
      collateral: { reserveId: Number(args.collateralReserveId), amount: args.collateralAmountRemoved.toString() },
    };
  }
  const position = { ...common, caller: args.caller.toLowerCase() as Address, reserveId: Number(args.reserveId) };
  switch (eventName) {
    case "Supply": return { ...position, kind: "supply", amount: args.suppliedAmount.toString() };
    case "Borrow": return { ...position, kind: "borrow", amount: args.drawnAmount.toString() };
    case "Repay": return { ...position, kind: "repay", amount: args.totalAmountRepaid.toString() };
    case "Withdraw": return { ...position, kind: "withdraw", amount: args.withdrawnAmount.toString() };
  }
}

export function optimismClient(url = process.env.OPTIMISM_RPC_URL || "https://mainnet.optimism.io") {
  return createPublicClient({ chain: optimism, transport: http(url, { timeout: 12_000, retryCount: 1 }) });
}

export type Client = ReturnType<typeof optimismClient>;

const membershipCall = (address: Address) => ({
  address: FACTORY, abi: factoryAbi, functionName: "isEtherFiSafe", args: [address],
} as const);

export async function verifySafes(client: Client, addresses: Address[], blockNumber: bigint) {
  const result = await client.multicall({ blockNumber, contracts: addresses.map(membershipCall) });
  return result.map(read => read.status === "success" ? read.result : null);
}

type Account = {
  healthFactor: bigint;
  totalCollateralValue: bigint;
  totalDebtValueRay: bigint;
};

export function normalizePosition(address: Address, accountData: Account, balances: Balance[] | null = null): Position {
  return {
    address,
    healthFactor: accountData.totalDebtValueRay === 0n ? null : accountData.healthFactor.toString(),
    collateral: accountData.totalCollateralValue.toString(),
    debt: accountData.totalDebtValueRay.toString(),
    balances,
  };
}

export async function accountBatch(client: Client, addresses: Address[], blockNumber: bigint) {
  const result = await client.multicall({
    blockNumber,
    contracts: addresses.map(address => ({
      address: SPOKE, abi: spokeAbi, functionName: "getUserAccountData", args: [address],
    }) as const),
  });
  return result.map((read, i) => read.status === "success" ? normalizePosition(addresses[i], read.result) : null);
}

export async function safeDetails(client: Client, address: Address, blockNumber: bigint): Promise<Position> {
  const [values, balances] = await client.readContract({
    address: LENS, abi: lensAbi, functionName: "getUserData", args: [SPOKE, address], blockNumber,
  });
  return normalizePosition(address, values, balances
    .filter(balance => balance.suppliedAssets > 0n || balance.totalDebt > 0n)
    .map(balance => ({
      reserveId: Number(balance.reserveId),
      supplied: balance.suppliedAssets.toString(),
      debt: balance.totalDebt.toString(),
      collateral: balance.usingAsCollateral,
    })));
}

export async function marketReserves(client: Client, blockNumber: bigint): Promise<Reserve[]> {
  try {
    const reserves = await client.readContract({
      address: LENS, abi: lensAbi, functionName: "getMarketData", args: [SPOKE], blockNumber,
    });
    return reserves.map(reserve => ({
      id: Number(reserve.reserveId), symbol: reserve.symbol, address: reserve.underlying,
      decimals: reserve.decimals, price: reserve.price.toString(),
    }));
  } catch {
    // One stale oracle can revert the Lens's all-reserve read. Resolve assets and prices independently.
    const [count, oracle] = await client.multicall({
      blockNumber, allowFailure: false, contracts: [
        { address: SPOKE, abi: spokeAbi, functionName: "getReserveCount" },
        { address: SPOKE, abi: spokeAbi, functionName: "ORACLE" },
      ],
    });
    const ids = Array.from({ length: Number(count) }, (_, index) => BigInt(index));
    const records = await client.multicall({
      blockNumber, allowFailure: false,
      contracts: ids.map(id => ({ address: SPOKE, abi: spokeAbi, functionName: "getReserve", args: [id] }) as const),
    });
    const [symbols, prices] = await Promise.all([
      client.multicall({
        blockNumber, contracts: records.map(([underlying]) => ({ address: underlying, abi: erc20Abi, functionName: "symbol" }) as const),
      }),
      client.multicall({
        blockNumber, contracts: ids.map(id => ({ address: oracle, abi: oracleAbi, functionName: "getReservePrice", args: [id] }) as const),
      }),
    ]);
    return records.map(([address, , , decimals], id) => {
      const symbol = symbols[id];
      const price = prices[id];
      return {
        id, address, decimals,
        symbol: symbol.status === "success" ? symbol.result : "Reserve " + id,
        price: price.status === "success" ? price.result.toString() : null,
      };
    });
  }
}

export async function priceLiquidationBlock(client: Client, events: MarketEvent[]) {
  if (!events.length) return;
  const blockNumber = BigInt(events[0].block);
  const ids = new Set<number>();
  for (const event of events) {
    if (
      event.block !== events[0].block ||
      event.kind !== "liquidation" ||
      !event.collateral ||
      !event.liquidation
    )
      throw Error("Expected liquidation events from a single block");
    ids.add(event.reserveId);
    ids.add(event.collateral.reserveId);
  }
  const oracle = await client.readContract({
    address: SPOKE,
    abi: spokeAbi,
    functionName: "ORACLE",
    blockNumber,
  });
  const values = await client.multicall({
    blockNumber,
    allowFailure: false,
    contracts: [...ids].map(
      (id) =>
        ({
          address: oracle,
          abi: oracleAbi,
          functionName: "getReservePrice",
          args: [BigInt(id)],
        }) as const,
    ),
  });
  if (values.length !== ids.size || values.some((price) => price <= 0n))
    throw Error("Missing historical reserve price");
  const prices = new Map([...ids].map((id, i) => [id, values[i].toString()]));
  for (const event of events) {
    event.liquidation!.debtPrice = prices.get(event.reserveId);
    event.liquidation!.collateralPrice = prices.get(event.collateral!.reserveId);
  }
}

export async function liquidationPrices(client: Client, event: MarketEvent) {
  if (!event.collateral || !event.liquidation) return;
  await priceLiquidationBlock(client, [event]);
}
