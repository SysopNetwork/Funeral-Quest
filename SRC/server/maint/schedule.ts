// 26.11.25.1 09:41PM
/**
 * Daily maintenance scheduling with an operator-chosen time of day and IANA time zone.
 *
 * Original behavior (maint.cpp maint_time_check): a timer compared the host's local calendar
 * date with the date of the last maintenance and ran maintenance ONCE when they differed -
 * so after downtime spanning several days, the game day advanced only once. We keep that.
 *
 * Modern model: each instant belongs to a "maintenance period", labelled by the local date on
 * which the period began. A period starts at timeOfDay (HH:MM) local time. Maintenance is due
 * whenever the current period differs from the period of the last run. Comparing periods
 * (instead of computing exact next-run instants) handles DST transitions:
 *  - spring forward over a skipped HH:MM → the first moment at/after it starts the period;
 *  - fall back over a repeated HH:MM → the period label does not change, so no second run.
 */

export interface MaintSchedule {
  timeOfDay: string; // "HH:MM"
  timeZone: string;  // IANA name
}

interface LocalParts { y: number; m: number; d: number; hh: number; mm: number }

function localParts(instant: Date, timeZone: string): LocalParts {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  });
  const parts: Record<string, string> = {};
  for (const p of fmt.formatToParts(instant)) parts[p.type] = p.value;
  return { y: +parts.year!, m: +parts.month!, d: +parts.day!, hh: +parts.hour!, mm: +parts.minute! };
}

function parseTime(timeOfDay: string): { hh: number; mm: number } {
  const m = /^(\d{2}):(\d{2})$/.exec(timeOfDay);
  if (!m) throw new Error(`Invalid maintenance time "${timeOfDay}"`);
  return { hh: +m[1]!, mm: +m[2]! };
}

function isoDate(y: number, m: number, d: number): string {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Label (local YYYY-MM-DD) of the maintenance period containing `instant`. */
export function maintPeriod(instant: Date, schedule: MaintSchedule): string {
  const { hh, mm } = parseTime(schedule.timeOfDay);
  const p = localParts(instant, schedule.timeZone);
  const beforeBoundary = p.hh * 60 + p.mm < hh * 60 + mm;
  if (!beforeBoundary) return isoDate(p.y, p.m, p.d);
  // Previous local calendar day (calendar arithmetic only - no time zone math needed).
  const prev = new Date(Date.UTC(p.y, p.m - 1, p.d - 1));
  return isoDate(prev.getUTCFullYear(), prev.getUTCMonth() + 1, prev.getUTCDate());
}

/** True when maintenance should run now. `lastRun` null means never run. */
export function isMaintDue(now: Date, lastRun: Date | null, schedule: MaintSchedule): boolean {
  if (lastRun === null) return true;
  return maintPeriod(now, schedule) !== maintPeriod(lastRun, schedule);
}

/**
 * Approximate next run (to the minute) for display in the admin dashboard.
 * Scans forward minute by minute; at most 2 days of steps, cheap enough for an admin view.
 */
export function nextMaintRun(now: Date, schedule: MaintSchedule): Date {
  const start = maintPeriod(now, schedule);
  const t = new Date(Math.floor(now.getTime() / 60_000) * 60_000);
  for (let i = 0; i < 2 * 24 * 60 + 120; i++) {
    t.setTime(t.getTime() + 60_000);
    if (maintPeriod(t, schedule) !== start) return t;
  }
  throw new Error('Could not compute next maintenance time');
}
