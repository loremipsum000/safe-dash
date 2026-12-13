// These routes share server code, but only need a subset of the public
// snapshot. Keep the tracing rules and deployment checks in sync.
export const snapshotFiles = [
  "activity-receipts.json.gz",
  "factory.db",
  "market-history.db",
  "position-history.json.gz",
  "positions.db",
  "recent-events.db",
  "seed.json",
  "whale-actions.db",
  "whales.json.gz",
];

export const apiSnapshots = {
  "/api/block": ["positions.db"],
  "/api/safes/[address]": ["market-history.db", "whale-actions.db", "whales.json.gz", "seed.json"],
  "/api/search": ["factory.db", "market-history.db"],
  "/api/export": snapshotFiles.filter((file) => file !== "whale-actions.db"),
  "/api/positions": ["positions.db", "factory.db"],
  "/api/activity/receipts": [
    "recent-events.db",
    "market-history.db",
    "activity-receipts.json.gz",
    "seed.json",
  ],
};

// The layout can save a label from any dashboard page. Verification uses
// the factory registry even on pages that don't display a directory.
export const pageSnapshots = {
  "/": ["factory.db", "positions.db"],
  "/activity": [
    "factory.db",
    "market-history.db",
    "recent-events.db",
    "activity-receipts.json.gz",
    "whales.json.gz",
  ],
  "/notifications": [
    "factory.db",
    "positions.db",
    "whales.json.gz",
    "position-history.json.gz",
    "activity-receipts.json.gz",
  ],
  "/safes/[address]": snapshotFiles.filter((file) => file !== "recent-events.db"),
  "/alerts": [],
  "/whales": [],
  "/_not-found": [],
  "/_global-error": [],
};
