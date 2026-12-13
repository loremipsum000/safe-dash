import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { apiSnapshots, pageSnapshots, snapshotFiles } from "./lib/snapshot-files.mjs";

const snapshot = process.env.VERCEL === "1" || process.env.SNAPSHOT_MODE === "1";
// Next matches substrings of the normalized entry name. A bare "/" matches
// every entry, and "/activity" also matches the receipt API.
function traceData(include) {
  const routes = { ...apiSnapshots, ...pageSnapshots };
  return Object.fromEntries(
    Object.entries(routes).map(([route, assets]) => [
      route === "/" ? "/app(?!/)" : "/app" + route.replace("[address]", "*"),
      snapshotFiles.filter((file) => assets.includes(file) === include).map((file) => "./data/" + file),
    ]),
  );
}
const config = {
  env: { NEXT_PUBLIC_SNAPSHOT_MODE: snapshot ? "1" : "0" },
  outputFileTracingExcludes: {
    "/*": ["./data/discovery-v1/**", "./data/*.sqlite*", "./data/*.tmp", "./.env*", "./audit/**"],
    ...(snapshot ? traceData(false) : {}),
  },
  allowedDevOrigins: ["127.0.0.1"],
  devIndicators: false,
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          ...(process.env.VERCEL === "1" || process.env.SECURE_COOKIES === "1"
            ? [{ key: "Strict-Transport-Security", value: "max-age=31536000" }]
            : []),
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          {
            key: "Content-Security-Policy",
            value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
          },
        ],
      },
    ];
  },
  serverExternalPackages: ["viem"],
  outputFileTracingRoot: fileURLToPath(new URL(".", import.meta.url)),
  outputFileTracingIncludes: {
    ...traceData(true),
    ...(!snapshot && {
      "/api/block": [
        "./data/positions.db",
        "./data/factory.db",
        "./data/position-history.json.gz",
        "./data/market-history.db",
        "./data/whales.json.gz",
        "./lib/*.ts",
        "./scripts/*.ts",
      ],
    }),
  },
};

export default function dashboardConfig(phase) {
  // A local build has writable routes. Refuse to serve it in snapshot mode.
  if (phase === "phase-production-server" && snapshot) {
    const manifest = JSON.parse(
      readFileSync(new URL("./.next/required-server-files.json", import.meta.url), "utf8"),
    );
    if (manifest.config.env.NEXT_PUBLIC_SNAPSHOT_MODE !== "1")
      throw Error("Run pnpm build:vercel before starting the snapshot server.");
  }
  return config;
}
