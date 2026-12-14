// Which morning an issue belongs to.
//
// The draft is built the evening before it is read (about 5pm Eastern) and sent about 6am
// Eastern. So the issue built on Thursday evening is Friday's issue. Anything that depends on
// the day of the week (the Friday week-in-review edition, the date in the prompt) has to use
// the day the issue is read, not the day it was built.

const NY = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", hourCycle: "h23",
});

/**
 * The calendar day (in New York) on which an issue built at `now` will go out, returned as
 * noon UTC of that day so getUTCDay() and a UTC-formatted label are stable everywhere.
 * Built at or after noon Eastern → the next day. Saturdays and Sundays roll to Monday.
 */
export function issueDay(now: Date = new Date()): Date {
  const p: Record<string, number> = {};
  for (const part of NY.formatToParts(now)) if (part.type !== "literal") p[part.type] = Number(part.value);
  const day = new Date(Date.UTC(p.year, p.month - 1, p.day, 12));
  if (p.hour >= 12) day.setUTCDate(day.getUTCDate() + 1);
  while (day.getUTCDay() === 0 || day.getUTCDay() === 6) day.setUTCDate(day.getUTCDate() + 1);
  return day;
}

export const isFridayIssue = (now: Date = new Date()): boolean => issueDay(now).getUTCDay() === 5;

export const issueDateLabel = (now: Date = new Date()): string =>
  issueDay(now).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });

// ---- when an unattended send may go out ------------------------------------------------------

const CHI_HOUR = new Intl.DateTimeFormat("en-US", { timeZone: "America/Chicago", hour: "numeric", hourCycle: "h23" });

/** First and last Central hour (inclusive start, exclusive end) in which a draft may be auto-sent. */
export const SEND_WINDOW = { from: 3, until: 11 };

/**
 * Whether an unattended send of a draft may go out at `now`. The letter is a morning letter:
 * 3am to 11am Central covers the 4:50am send, the 5:55 to 7:00am fallbacks and a late morning
 * recovery. On 2026-12-09 GitHub started the morning send cron fourteen hours late, at 7:08pm
 * Central, eighteen minutes after the next day's draft was built, and mailed it that evening.
 * An issue an editor approved, or a send a person starts by hand, is not held to this.
 */
export function inSendWindow(now: Date = new Date()): boolean {
  const hour = Number(CHI_HOUR.format(now));
  return hour >= SEND_WINDOW.from && hour < SEND_WINDOW.until;
}
