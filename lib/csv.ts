// Stream a bounded number of rows per pull. Calling return() on disconnect
// also releases an open SQLite iterator in the underlying generator.
export type Cell = string | number | null;
export function csvLine(cells: Cell[]) {
  return (
    cells
      .map((value) => {
        if (value === null) return "";
        if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
        // Spreadsheet programs may evaluate a quoted formula in a user label.
        const safe = /^[\t\r\n]|^\s*[=+@-]/.test(value) ? "'" + value : value;
        return '"' + safe.replaceAll('"', '""') + '"';
      })
      .join(",") + "\r\n"
  );
}
export function csvStream(rows: Generator<Cell[]>) {
  const encoder = new TextEncoder();
  let prefix = "\uFEFF";
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      let chunk = prefix;
      prefix = "";
      for (let n = 0; n < 512; n++) {
        const row = rows.next();
        if (row.done) {
          if (chunk) controller.enqueue(encoder.encode(chunk));
          controller.close();
          return;
        }
        chunk += csvLine(row.value);
      }
      controller.enqueue(encoder.encode(chunk));
    },
    cancel() {
      rows.return(undefined);
    },
  });
}
