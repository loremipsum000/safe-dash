// RPC clients include credentials in endpoint URLs and extra diagnostic lines.
export function logMessage(error: unknown) {
  if (!(error instanceof Error)) return "Request failed";
  return error.message
    .split("\n", 1)[0]
    .replace(/https?:\/\/[^\s]+/gi, "[endpoint]")
    .slice(0, 150);
}
