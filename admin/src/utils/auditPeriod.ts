export type AuditHistoryPeriod = 'last_24_hours' | 'last_week' | 'last_month' | 'custom';

export interface AuditPeriodSelection {
  period: AuditHistoryPeriod;
  startDateStr: string;
  startTimeStr: string;
  endDateStr: string;
  endTimeStr: string;
}

export interface AppliedAuditFilter {
  period: AuditHistoryPeriod;
  startDate?: string;
  endDate?: string;
}

export const AUDIT_PERIOD_OPTIONS: Array<{ value: AuditHistoryPeriod; label: string }> = [
  { value: 'last_24_hours', label: 'Last 24 Hours' },
  { value: 'last_week', label: 'Last Week' },
  { value: 'last_month', label: 'Last Month' },
  { value: 'custom', label: 'Custom Date & Time' },
];

export const DEFAULT_PLUGIN_TIMEZONE = 'Asia/Kolkata';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_LOOKBACK_MS = 365 * DAY_MS;

export function getPeriodDisplayLabel(period: AuditHistoryPeriod): string {
  return AUDIT_PERIOD_OPTIONS.find((o) => o.value === period)?.label || 'Last 24 Hours';
}

function getWallPartsInTimezone(ms: number, timeZone: string) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(new Date(ms));
  const map: Record<string, number> = {};
  for (const p of parts) {
    if (p.type !== 'literal') {
      map[p.type] = Number(p.value);
    }
  }
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour: map.hour === 24 ? 0 : map.hour,
    minute: map.minute,
    second: map.second,
  };
}

/**
 * Converts a wall-clock YYYY-MM-DD + HH:mm pair interpreted in `timeZone` into UTC epoch milliseconds.
 */
export function zonedDateTimeToUtcMs(
  dateStr: string,
  timeStr: string,
  timeZone: string = DEFAULT_PLUGIN_TIMEZONE
): number {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || '').trim());
  const timeMatch = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(timeStr || '').trim());
  if (!dateMatch || !timeMatch) return Number.NaN;

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]);
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  const second = Number(timeMatch[3] || 0);

  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    return Number.NaN;
  }

  const targetWallMs = Date.UTC(year, month - 1, day, hour, minute, second, 0);
  // Check that calendar date didn't overflow (e.g., Feb 30 -> Mar 2)
  const check = new Date(targetWallMs);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return Number.NaN;
  }

  const safeTz = timeZone || DEFAULT_PLUGIN_TIMEZONE;
  let guess = targetWallMs;
  for (let i = 0; i < 2; i++) {
    const wp = getWallPartsInTimezone(guess, safeTz);
    const actualWallMs = Date.UTC(wp.year, wp.month - 1, wp.day, wp.hour, wp.minute, wp.second, 0);
    guess += targetWallMs - actualWallMs;
  }
  return guess;
}

export function getDefaultCustomSelection(
  timeZone: string = DEFAULT_PLUGIN_TIMEZONE,
  nowMs: number = Date.now()
): AuditPeriodSelection {
  const safeTz = timeZone || DEFAULT_PLUGIN_TIMEZONE;
  const formatInputs = (ms: number) => {
    const wp = getWallPartsInTimezone(ms, safeTz);
    const pad = (n: number) => String(n).padStart(2, '0');
    return {
      dateStr: `${wp.year}-${pad(wp.month)}-${pad(wp.day)}`,
      timeStr: `${pad(wp.hour)}:${pad(wp.minute)}`,
    };
  };
  const start = formatInputs(nowMs - DAY_MS);
  const end = formatInputs(nowMs);
  return {
    period: 'last_24_hours',
    startDateStr: start.dateStr,
    startTimeStr: start.timeStr,
    endDateStr: end.dateStr,
    endTimeStr: end.timeStr,
  };
}

export function formatIsoInTimezone(isoStr: string | undefined, timeZone: string = DEFAULT_PLUGIN_TIMEZONE): string {
  if (!isoStr) return '—';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return String(isoStr);
  try {
    return new Intl.DateTimeFormat(undefined, {
      timeZone: timeZone || DEFAULT_PLUGIN_TIMEZONE,
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      timeZoneName: 'short',
    }).format(d);
  } catch {
    return d.toISOString();
  }
}

export function validateAndBuildAuditPeriodPayload(
  selection: AuditPeriodSelection,
  timeZone: string = DEFAULT_PLUGIN_TIMEZONE,
  nowMs: number = Date.now()
):
  | { valid: true; payload: AppliedAuditFilter }
  | { valid: false; error: string } {
  const period = selection.period;
  if (period === 'last_24_hours' || period === 'last_week' || period === 'last_month') {
    return { valid: true, payload: { period } };
  }

  if (period === 'custom') {
    if (
      !selection.startDateStr ||
      !selection.startTimeStr ||
      !selection.endDateStr ||
      !selection.endTimeStr
    ) {
      return { valid: false, error: 'Please select start date, start time, end date, and end time.' };
    }

    const startMs = zonedDateTimeToUtcMs(
      selection.startDateStr,
      selection.startTimeStr,
      timeZone || DEFAULT_PLUGIN_TIMEZONE
    );
    const endMs = zonedDateTimeToUtcMs(
      selection.endDateStr,
      selection.endTimeStr,
      timeZone || DEFAULT_PLUGIN_TIMEZONE
    );

    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
      return { valid: false, error: 'Invalid custom date or time entered.' };
    }
    if (startMs > endMs) {
      return { valid: false, error: 'Start date/time cannot be later than end date/time.' };
    }
    if (startMs > nowMs || endMs > nowMs) {
      return { valid: false, error: 'Future dates and times are not allowed.' };
    }
    if (startMs < nowMs - MAX_LOOKBACK_MS) {
      return { valid: false, error: 'Custom range cannot be older than the previous 365 days.' };
    }

    return {
      valid: true,
      payload: {
        period: 'custom',
        startDate: new Date(startMs).toISOString(),
        endDate: new Date(endMs).toISOString(),
      },
    };
  }

  return { valid: false, error: 'Unsupported date period selected.' };
}
