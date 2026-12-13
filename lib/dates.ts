const dateTime = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});
const timeOnly = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});
const dateOnly = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export const dateLabel = (t: number) => dateOnly.format(new Date(t * 1000));
export const timeLabel = (t: number) => timeOnly.format(new Date(t * 1000));
export const dateTimeLabel = (t: number) => dateTime.format(new Date(t * 1000));

// Only the portfolio header uses local time. Reports and receipt tables stay in UTC.
const snapshotTime = (timeZone?: string) =>
  new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZoneName: "short",
    timeZone,
  });
const localTime = snapshotTime();
export function snapshotLabel(timestamp: number, now: number, timeZone?: string) {
  const local = (timeZone === undefined ? localTime : snapshotTime(timeZone)).format(timestamp * 1000);
  const seconds = now - timestamp;
  const age =
    seconds < 0
      ? ""
      : seconds < 60
        ? "just now"
        : seconds < 3600
          ? Math.floor(seconds / 60) + "m ago"
          : seconds < 172800
            ? Math.floor(seconds / 3600) + "h ago"
            : Math.floor(seconds / 86400) + "d ago";
  return { local, age };
}
