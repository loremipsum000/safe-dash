import { feeUsd } from "@/lib/liquidation";

export function FeeBreakdown({ fees }: { fees: { gross: bigint; revenue: bigint; reward: bigint } | null }) {
  return (
    <div className="fee-detail">
      {fees ? (
        <>
          <div>
            <span>{fees.gross < 0n ? "Liquidation spread" : "Gross liquidation fees"}</span>
            <strong>{feeUsd(fees.gross)}</strong>
          </div>
          <div>
            <span>{fees.reward < 0n ? "Liquidator loss" : "Liquidator reward"}</span>
            <strong>{feeUsd(fees.reward)}</strong>
          </div>
          <div>
            <span>Protocol revenue</span>
            <strong>{feeUsd(fees.revenue)}</strong>
          </div>
        </>
      ) : (
        <small>Missing share data or historical prices. Fees unavailable.</small>
      )}
    </div>
  );
}
