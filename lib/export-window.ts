export const exportSize = 50_000;

export class ExportTooLarge extends Error {}

// A plain download must be complete. Only explicit part requests may return a slice.
export class ExportWindow {
  parts = 1;
  timestamp = 0;
  count = 0;
  constructor(part: number | null) {
    this.part = part;
  }
  readonly part: number | null;

  bounds(count: number, timestamp: number) {
    this.timestamp = timestamp;
    this.count = count;
    this.parts = Math.max(1, Math.ceil(count / exportSize));
    if (this.parts > 1 && this.part === null) throw new ExportTooLarge();
    return [exportSize, ((this.part ?? 1) - 1) * exportSize] as const;
  }
  slice<T>(rows: T[], timestamp: number) {
    const [size, offset] = this.bounds(rows.length, timestamp);
    return rows.slice(offset, offset + size);
  }
}
