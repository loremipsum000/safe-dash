import { createHash } from "node:crypto";
import type { Capture } from "./types.ts";

// Keep the on-disk keys compatible with both existing SQLite stores. Positions
// retry missing Safes. Signals depend on observed accounts and history windows.
export function captureKey(capture: Capture, scope: "positions" | "signals") {
  const { mode, blockHash, positions, missingPositions, windows } = capture;
  const addresses = positions.map((p) => p.address);
  const fields =
    scope === "positions"
      ? [mode, blockHash, ...addresses.concat(missingPositions).sort()]
      : [
          blockHash,
          mode,
          windows.map((w) => [w.fromBlock, w.toBlock, ...w.kinds].join("/")).join(","),
          addresses.sort().join(","),
        ];
  return createHash("sha256").update(fields.join(":")).digest("hex");
}
