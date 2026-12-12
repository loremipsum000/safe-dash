// The SVG path and inspection cursor share the same control points.
export const sparkWidth = 600;
type Point = { x: number; y: number | null; controls?: [number, number] };

export function sparkGeometry(values: (number | null)[], times?: number[]) {
  const valid = values.filter((v) => v !== null);
  if (!valid.length) return null;
  const min = Math.min(...valid),
    max = Math.max(...valid);
  // A tiny drift must not swing from the bottom to the top of a KPI.
  const extent = Math.max(max - min, times ? Math.abs(valid[0]) * 0.001 : 0);
  const points: Point[] = values.map((v, i) => ({
    x: times
      ? ((times[i] - times[0]) * sparkWidth) / Math.max(1, times[times.length - 1] - times[0])
      : (i * sparkWidth) / Math.max(1, values.length - 1),
    y: v === null ? null : extent ? 50 - ((v - (min + max) / 2) / extent) * 76 : 50,
  }));
  const slope = (i: number) =>
    (points[i + 1].y! - points[i].y!) / Math.max(0.001, points[i + 1].x - points[i].x);
  function tangent(i: number) {
    if (points[i - 1]?.y == null) return slope(i);
    if (points[i + 1]?.y == null) return slope(i - 1);
    const a = slope(i - 1),
      b = slope(i);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  }
  const paths: string[][] = [];
  for (const [i, p] of points.entries()) {
    if (p.y === null) continue;
    const prev = points[i - 1];
    const end = p.x.toFixed(2) + " " + p.y.toFixed(2);
    if (prev?.y == null) paths.push(["M" + end]);
    else if (!times) paths.at(-1)!.push("L" + end);
    else {
      // The x handles are at thirds, so x(t) is linear even on a steep segment.
      const h = (p.x - prev.x) / 3;
      p.controls = [prev.y + tangent(i - 1) * h, p.y - tangent(i) * h];
      paths
        .at(-1)!
        .push(
          "C" +
            [prev.x + h, p.controls[0], p.x - h, p.controls[1]].map((v) => v.toFixed(2)).join(" ") +
            " " +
            end,
        );
    }
  }
  return { paths, points };
}

// Only the marker is interpolated. The label always references a real observation.
export function inspectSpark(points: Point[], x: number) {
  let lo = 0,
    hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (points[mid].x < x) lo = mid + 1;
    else hi = mid;
  }
  const b = points[lo];
  if (!lo || x >= b.x) return { index: lo, x: b.x, y: b.y };
  const a = points[lo - 1];
  const t = (x - a.x) / (b.x - a.x),
    u = 1 - t;
  const index = t <= 0.5 ? lo - 1 : lo;
  if (a.y === null || b.y === null) return { index, x, y: null };
  if (a.y === b.y) return { index, x, y: a.y };
  const y = b.controls
    ? u ** 3 * a.y + 3 * u * u * t * b.controls[0] + 3 * u * t * t * b.controls[1] + t ** 3 * b.y
    : u * a.y + t * b.y;
  return { index, x, y };
}
