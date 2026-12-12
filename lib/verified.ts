import { optimismClient, verifySafes } from "./chain.ts";
import { factoryFile } from "./market-history.ts";
import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { readCapture } from "./store.ts";
import type { Address } from "./types.ts";

// Independent from the reference portfolio. A pasted address must pass the same
// factory check as a Safe discovered by the indexer before we accept a write.
export async function verifiedSafe(address: Address) {
  if (readCapture().positions.some((p) => p.address === address)) return true;
  if (existsSync(factoryFile)) {
    const db = new DatabaseSync(factoryFile, { readOnly: true });
    try {
      if (db.prepare("SELECT 1 FROM safes WHERE address=? LIMIT 1").get(address)) return true;
    } finally {
      db.close();
    }
  }
  const client = optimismClient();
  const [chain, blockNumber] = await Promise.all([client.getChainId(), client.getBlockNumber()]);
  if (chain !== 10) throw Error("Expected OP Mainnet");
  const [ok] = await verifySafes(client, [address], blockNumber);
  if (ok == null) throw Error("Safe verification unavailable");
  return ok;
}
