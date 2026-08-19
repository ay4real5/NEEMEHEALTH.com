import type { ISODate, ISODateTime, TimeOfDay } from '../types/common.types';

/**
 * Date helpers.
 *
 * Everything is stored in UTC. Agencies operate in a local timezone, and a
 * "visit on the 3rd" means the 3rd where the patient lives - so display and
 * scheduling boundaries always go through the agency timezone.
 */

export function toISODate(date: Date): ISODate {
  return date.toISOString().slice(0, 10);
}

export function parseISODate(value: ISODate): Date {
  // Append the time so the value is not shifted by the runtime's local offset.
  return new Date(`${value}T00:00:00.000Z`);
}

/** Calendar date in a named IANA timezone, e.g. `America/New_York`. */
export function toISODateInTimezone(instant: Date, timezone: string): ISODate {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Combine a calendar date and wall-clock time in a timezone into an instant. */
export function combineDateAndTime(date: ISODate, time: TimeOfDay, timezone: string): Date {
  const [hours, minutes] = time.split(':').map(Number);
  // Start from the naive UTC interpretation, then correct by the zone offset.
  const naive = new Date(`${date}T${pad(hours)}:${pad(minutes)}:00.000Z`);
  const offsetMinutes = timezoneOffsetMinutes(naive, timezone);
  return new Date(naive.getTime() - offsetMinutes * 60_000);
}

/** Minutes that `timezone` is ahead of UTC at the given instant (DST-aware). */
export function timezoneOffsetMinutes(instant: Date, timezone: string): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const parts = dtf.formatToParts(instant);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? '0');
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour') % 24,
    get('minute'),
    get('second'),
  );
  return (asUtc - instant.getTime()) / 60_000;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function minutesBetween(start: ISODateTime | Date, end: ISODateTime | Date): number {
  const s = start instanceof Date ? start : new Date(start);
  const e = end instanceof Date ? end : new Date(end);
  return Math.round((e.getTime() - s.getTime()) / 60_000);
}

export function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

export function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60_000);
}

export function timeToMinutes(time: TimeOfDay): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

export function minutesToTime(minutes: number): TimeOfDay {
  const m = ((minutes % 1440) + 1440) % 1440;
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

/** Half-open interval overlap: touching endpoints do not count as a clash. */
export function timeRangesOverlap(
  aStart: TimeOfDay,
  aEnd: TimeOfDay,
  bStart: TimeOfDay,
  bEnd: TimeOfDay,
): boolean {
  return timeToMinutes(aStart) < timeToMinutes(bEnd) && timeToMinutes(bStart) < timeToMinutes(aEnd);
}

export function dateRangesOverlap(
  aStart: ISODate,
  aEnd: ISODate,
  bStart: ISODate,
  bEnd: ISODate,
): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

/** Age in whole years, as of `asOf` (defaults to now). */
export function calculateAge(dateOfBirth: ISODate, asOf: Date = new Date()): number {
  const dob = parseISODate(dateOfBirth);
  let age = asOf.getUTCFullYear() - dob.getUTCFullYear();
  const monthDiff = asOf.getUTCMonth() - dob.getUTCMonth();
  if (monthDiff < 0 || (monthDiff === 0 && asOf.getUTCDate() < dob.getUTCDate())) {
    age--;
  }
  return age;
}

export function daysUntil(date: ISODate, from: Date = new Date()): number {
  const target = parseISODate(date);
  const start = parseISODate(toISODate(from));
  return Math.round((target.getTime() - start.getTime()) / 86_400_000);
}

export function isPastDate(date: ISODate, from: Date = new Date()): boolean {
  return daysUntil(date, from) < 0;
}

/** Every date in `[start, end]` inclusive. */
export function eachDayInRange(start: ISODate, end: ISODate): ISODate[] {
  const out: ISODate[] = [];
  let cursor = parseISODate(start);
  const last = parseISODate(end);
  while (cursor <= last) {
    out.push(toISODate(cursor));
    cursor = addDays(cursor, 1);
  }
  return out;
}

/** 0 = Sunday ... 6 = Saturday. */
export function dayOfWeek(date: ISODate): number {
  return parseISODate(date).getUTCDay();
}

/**
 * Medicare home-health certification periods run 60 days, with the start date
 * counting as day 1 - so the end date is start + 59 days.
 */
export function certificationPeriodEnd(start: ISODate): ISODate {
  return toISODate(addDays(parseISODate(start), 59));
}

/** X12 date format `CCYYMMDD`. */
export function toX12Date(date: ISODate | Date): string {
  const iso = date instanceof Date ? toISODate(date) : date;
  return iso.replace(/-/g, '');
}

/** X12 time format `HHMM`. */
export function toX12Time(instant: Date): string {
  return `${pad(instant.getUTCHours())}${pad(instant.getUTCMinutes())}`;
}

export function formatDuration(totalMinutes: number): string {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}
