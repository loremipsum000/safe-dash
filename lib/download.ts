// Check each part before making a file available. A cleanly closed response
// can still be short. Count records without decoding labels or splitting on
// newlines inside quoted fields. Escaped quotes toggle twice.
async function countRecords(blob: Blob, signal: AbortSignal) {
  const reader = blob.stream().getReader();
  let quoted = false,
    lines = 0,
    last = -1;
  try {
    while (true) {
      signal.throwIfAborted();
      const { done, value } = await reader.read();
      if (done) break;
      for (let i = 0; i < value.length; i++) {
        const byte = value[i];
        if (byte === 34) quoted = !quoted;
        if (byte === 10 && !quoted) {
          if (last !== 13) throw Error("Invalid CSV. Retry export.");
          lines++;
        }
        last = byte;
      }
    }
  } finally {
    reader.releaseLock();
  }
  if (quoted || last !== 10 || !lines) throw Error("Incomplete CSV. Retry export.");
  return lines - 1;
}

// Assemble one download without decoding tens of MB of CSV to a JS string.
export async function collectParts(path: string, signal: AbortSignal, progress: (value: string) => void) {
  let parts = 1;
  let version = "";
  let filename = "";
  let header = "";
  let received = 0;
  const chunks: Blob[] = [];
  for (let part = 1; part <= parts; part++) {
    const response = await fetch(path + "&part=" + part, { signal });
    if (response.status === 429) throw Error("Export limit reached. Retry in a minute.");
    if (!response.ok || !response.headers.get("content-type")?.startsWith("text/csv"))
      throw Error("Export failed. Try again.");
    const count = Number(response.headers.get("X-Export-Parts"));
    const snapshot = response.headers.get("X-Export-Snapshot");
    const rows = response.headers.get("X-Export-Rows");
    const current = [snapshot, rows, count].join(":");
    if (
      !Number.isSafeInteger(count) ||
      count < 1 ||
      !snapshot ||
      !rows ||
      !/^\d+$/.test(rows) ||
      !Number.isSafeInteger(Number(rows)) ||
      (part > 1 && current !== version)
    )
      throw Error("Snapshot changed. Retry export.");
    version = current;
    parts = count;
    if (parts > 1) progress("Exporting " + part + " of " + parts);
    const blob = await response.blob();
    const prefix = await blob.slice(0, 1024).text();
    const newline = prefix.indexOf("\r\n");
    if (!prefix.startsWith('"Safe address","Label",') || newline < 0)
      throw Error("Invalid CSV. Retry export.");
    const heading = prefix.slice(0, newline + 2);
    if (part > 1 && heading !== header) throw Error("CSV columns changed. Retry export.");
    received += await countRecords(blob, signal);
    if (received > Number(rows) || (part === parts && received !== Number(rows)))
      throw Error("Incomplete CSV. Retry export.");
    if (part === 1) {
      header = heading;
      filename =
        response.headers
          .get("Content-Disposition")
          ?.match(/filename="([\w.-]+)"/)?.[1]
          ?.replace("-part-1.csv", ".csv") ?? "safes.csv";
      chunks.push(blob);
    } else {
      // Blob.text drops the UTF-8 BOM. Each part starts with the same header.
      const bytes = new Uint8Array(await blob.slice(0, 3).arrayBuffer());
      const bom = bytes[0] === 239 && bytes[1] === 187 && bytes[2] === 191;
      const offset = new Blob([header]).size + (bom ? 3 : 0);
      chunks.push(blob.slice(offset));
    }
  }
  signal.throwIfAborted();
  return { filename, blob: new Blob(chunks, { type: "text/csv;charset=utf-8" }) };
}

export async function downloadParts(path: string, signal: AbortSignal, progress: (value: string) => void) {
  const { blob, filename } = await collectParts(path, signal, progress);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
