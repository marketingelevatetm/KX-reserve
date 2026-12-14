export const STORE_TIMEZONE = 'America/Toronto';

const torontoPartsFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: STORE_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23'
});

function extractTorontoParts(ms) {
  const parts = torontoPartsFormatter.formatToParts(new Date(ms));
  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const hour = Number(map.hour === '24' ? 0 : map.hour);
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour,
    minute: Number(map.minute),
    second: Number(map.second),
    dateStr: `${map.year}-${map.month}-${map.day}`
  };
}

/**
 * Returns today's (or given timestamp's) YYYY-MM-DD calendar date in America/Toronto.
 */
export function getTorontoDateStr(dateInput = Date.now()) {
  const ms = dateInput instanceof Date ? dateInput.getTime() : Number(dateInput);
  return extractTorontoParts(Number.isFinite(ms) ? ms : Date.now()).dateStr;
}

/**
 * Adds integer days to a YYYY-MM-DD date string without browser timezone drift.
 */
export function addDaysToTorontoDateStr(dateStr, days) {
  if (!dateStr || !dateStr.includes('-')) {
    return getTorontoDateStr(Date.now() + days * 86400000);
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days, 12, 0, 0));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

/**
 * Returns Toronto { year, month } (0-indexed month) for monthly calendar pickers.
 */
export function getTorontoYearMonth(dateInput = Date.now()) {
  const ms = dateInput instanceof Date ? dateInput.getTime() : Number(dateInput);
  const { year, month } = extractTorontoParts(Number.isFinite(ms) ? ms : Date.now());
  return { year, month: month - 1 };
}

/**
 * Converts a Toronto wall-clock YYYY-MM-DD date and HH:MM time into exact UTC epoch ms,
 * accounting automatically for EST (-05:00) vs EDT (-04:00) daylight saving transitions.
 */
export function parseTorontoDateTimeMs(dateStr, timeStr = '00:00') {
  if (!dateStr || typeof dateStr !== 'string' || !dateStr.includes('-')) return NaN;
  const [y, m, d] = dateStr.split('-').map(Number);
  let hh = 0;
  let mm = 0;
  if (timeStr && typeof timeStr === 'string' && timeStr.includes(':')) {
    const [hPart, mPart] = timeStr.split(':');
    hh = parseInt(hPart, 10) || 0;
    mm = parseInt(mPart, 10) || 0;
  }
  const targetWallUtc = Date.UTC(y, m - 1, d, hh, mm, 0);

  let guess = targetWallUtc;
  for (let i = 0; i < 2; i++) {
    const p = extractTorontoParts(guess);
    const actualWallUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
    const offsetMs = actualWallUtc - guess;
    guess = targetWallUtc - offsetMs;
  }
  return guess;
}

/**
 * Returns day of week (0 = Sun .. 6 = Sat) for a YYYY-MM-DD date string.
 */
export function getTorontoDayOfWeek(dateStr) {
  if (!dateStr || !dateStr.includes('-')) return new Date().getDay();
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12, 0, 0)).getUTCDay();
}

/**
 * Formats a YYYY-MM-DD date string strictly in America/Toronto.
 */
export function formatTorontoDate(
  dateStr,
  options = { weekday: 'short', month: 'short', day: 'numeric' }
) {
  if (!dateStr || typeof dateStr !== 'string' || !dateStr.includes('-')) return dateStr;
  const noonMs = parseTorontoDateTimeMs(dateStr, '12:00');
  if (!Number.isFinite(noonMs)) return dateStr;
  return new Date(noonMs).toLocaleDateString('en-US', {
    ...options,
    timeZone: STORE_TIMEZONE
  });
}

/**
 * Formats a timestamp's clock time strictly in America/Toronto.
 */
export function formatTorontoClock(
  dateInput = Date.now(),
  options = { hour: '2-digit', minute: '2-digit', second: '2-digit' }
) {
  const ms = dateInput instanceof Date ? dateInput.getTime() : Number(dateInput);
  return new Date(Number.isFinite(ms) ? ms : Date.now()).toLocaleTimeString('en-US', {
    ...options,
    timeZone: STORE_TIMEZONE
  });
}

/**
 * Returns the 0..23 hour in America/Toronto for a timestamp.
 */
export function getTorontoHour(dateInput = Date.now()) {
  const ms = dateInput instanceof Date ? dateInput.getTime() : Number(dateInput);
  return extractTorontoParts(Number.isFinite(ms) ? ms : Date.now()).hour;
}

/**
 * Returns 24h HH:MM wall-clock time strictly in America/Toronto.
 */
export function getTorontoTimeHHMM(dateInput = Date.now()) {
  const ms = dateInput instanceof Date ? dateInput.getTime() : Number(dateInput);
  const p = extractTorontoParts(Number.isFinite(ms) ? ms : Date.now());
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

/**
 * Adds duration minutes to an HH:MM time string, clamping at 23:59 on the same calendar day
 * so late-evening blocks never wrap past midnight and invert range checks.
 */
export function addMinutesToHHMM(timeStr = '00:00', durationMins = 90) {
  const [h, m] = String(timeStr || '00:00').split(':').map(Number);
  const startTotal = (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
  const clamped = Math.min(23 * 60 + 59, Math.max(startTotal, startTotal + (Number(durationMins) || 90)));
  return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
}
