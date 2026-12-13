import { fileURLToPath } from "node:url";

const snapshot = process.env.VERCEL === "1" || process.env.SNAPSHOT_MODE === "1";
const config = {
  env: { NEXT_PUBLIC_SNAPSHOT_MODE: snapshot ? "1" : "0" },
  outputFileTracingExcludes: {
    "/*": ["./data/discovery-v1/**", "./data/*.sqlite*", "./data/*.tmp", "./.env*"],
  },
  allowedDevOrigins: ["127.0.0.1"],
  devIndicators: false,
  poweredByHeader: false,
  serverExternalPackages: ["viem"],
  outputFileTracingRoot: fileURLToPath(new URL(".", import.meta.url)),
  outputFileTracingIncludes: {
    "/": ["./data/position-history.json.gz", "./data/factory.db", "./data/positions.db"],
    "/api/search": ["./data/factory.db", "./data/market-history.db"],
    "/api/export": [
      "./data/recent-events.db",
      "./data/positions.db",
      "./data/factory.db",
      "./data/market-history.db",
      "./data/whales.json.gz",
      "./data/position-history.json.gz",
      "./data/activity-receipts.json.gz",
    ],
    "/api/positions": ["./data/positions.db", "./data/factory.db"],
    "/api/block": snapshot
      ? []
      : [
          "./data/positions.db",
          "./data/factory.db",
          "./data/position-history.json.gz",
          "./data/market-history.db",
          "./data/whales.json.gz",
          "./lib/*.ts",
          "./scripts/*.ts",
        ],
    "/api/safes/*": ["./data/market-history.db", "./data/whales.json.gz", "./data/whale-actions.db"],
    "/safes/*": [
      "./data/positions.db",
      "./data/factory.db",
      "./data/market-history.db",
      "./data/whale-actions.db",
      "./data/whales.json.gz",
      "./data/position-history.json.gz",
      "./data/activity-receipts.json.gz",
    ],
    "/notifications": [
      "./data/positions.db",
      "./data/factory.db",
      "./data/whales.json.gz",
      "./data/position-history.json.gz",
      "./data/activity-receipts.json.gz",
    ],
    "/activity": [
      "./data/recent-events.db",
      "./data/factory.db",
      "./data/activity-receipts.json.gz",
      "./data/whales.json.gz",
      "./data/market-history.db",
    ],
    "/api/activity/receipts": [
      "./data/recent-events.db",
      "./data/activity-receipts.json.gz",
      "./data/market-history.db",
    ],
  },
};

export default config;
