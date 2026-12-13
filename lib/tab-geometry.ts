// The SVG is drawn on the stroke centreline. A shoulder and a panel
// corner share each side gap, so their tangents never pass one another.
export const tabShape = { radius: 12, stroke: 1, height: 44, travel: 200, scroll: 400 } as const;
export type Edges = { left: number; right: number };

export function tabGeometry(width: number, edges: Edges) {
  const { radius, height, stroke } = tabShape;
  const x = stroke / 2,
    end = width - x,
    base = height + x;
  const left = Math.max(x, edges.left);
  const right = Math.min(end, edges.right);
  const crown = Math.min(radius, (right - left) / 2);
  const a = Math.min(radius, (left - x) / 2);
  const b = Math.min(radius, (end - right) / 2);
  return { x, end, base, left, right, crown, leftRadius: a, rightRadius: b };
}

export function tabOutline(width: number, edges: Edges) {
  const { radius } = tabShape;
  const { x, end, base, left, right, crown, leftRadius: a, rightRadius: b } = tabGeometry(width, edges);
  const bottom = base + radius;
  const arc = (r: number, sweep: 0 | 1, x: number, y: number) =>
    r > 0 ? ["A", r, r, 0, 0, sweep, x, y] : ["L", x, y];
  const trace =
    crown <= 0
      ? [
          "M",
          x,
          bottom,
          ...arc(radius, 1, x + radius, base),
          "H",
          end - radius,
          ...arc(radius, 1, end, bottom),
        ]
      : [
          "M",
          x,
          bottom,
          "V",
          base + a,
          ...arc(a, 1, x + a, base),
          "H",
          left - a,
          ...arc(a, 0, left, base - a),
          "V",
          x + crown,
          ...arc(crown, 1, left + crown, x),
          "H",
          right - crown,
          ...arc(crown, 1, right, x + crown),
          "V",
          base - b,
          ...arc(b, 0, right + b, base),
          "H",
          end - b,
          ...arc(b, 1, end, base + b),
          "V",
          bottom,
        ];
  return trace.join(" ");
}

// Interpolate the two edges independently so different label widths and
// interrupted selections follow the same motion, including at the frame edge.
export function interpolate(start: number, end: number, elapsed: number, duration: number) {
  const t = Math.max(0, Math.min(1, elapsed / duration));
  return end + (start - end) * (1 - t) ** 3;
}
