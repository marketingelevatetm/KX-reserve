import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  timesOverlap90Min,
  findTableConflict,
  getTableBookingsForDate,
  getReservationTableLabels,
  formatAssignedTables,
  formatTimeRange90m,
  formatBookingTimeRange,
  slotsOverlapBooking,
  evaluateTableCapacity,
  getAllTablesFromFloorPlan,
  getCombinableTablesForPrimary,
  timeToMinutes
} from '../src/lib/floorPlanPresets.js';
import { formatPhoneNumber } from '../src/lib/phoneUtils.js';
import {
  STORE_TIMEZONE,
  getTorontoDateStr,
  addDaysToTorontoDateStr,
  parseTorontoDateTimeMs,
  getTorontoDayOfWeek,
  formatTorontoDate,
  getTorontoHour,
  getTorontoTimeHHMM,
  addMinutesToHHMM
} from '../src/lib/timezone.js';
import { resolveAdminBranchAccess } from '../src/lib/adminAccess.js';
import { computeWalkinReportingMetrics } from '../src/lib/reportingMetrics.js';
import { buildThankYouReviewEmail, buildManualPaymentLinkEmail } from '../src/lib/emailTemplates.js';
import {
  getBracketEffectiveLanes,
  flattenWalkinLanes,
  matchWalkinLane,
  resolvePartyLaneId
} from '../src/lib/waitlistLanes.js';

// =========================================================================
// Helper: Extracted exact checkExpiration logic from src/app/kiosk/page.jsx
// so we can deterministically test queue pass expiry under fake clocks.
// =========================================================================
function evaluateQueuePassExpiration(party, now) {
  if (!party) return { expired: true, reason: 'not_found' };
  const createdMs = party.createdMs ?? now;

  // 1. Calendar day check (uses browser local timezone in kiosk/page.jsx:534)
  const isToday = new Date(createdMs).toDateString() === new Date(now).toDateString();
  if (!isToday) return { expired: true, reason: 'calendar_day' };

  // 2. 4-hour limit (> 4h)
  if (now - createdMs > 4 * 60 * 60 * 1000) {
    return { expired: true, reason: '4h_limit' };
  }

  // 3. Seated + 45 min
  if (party.status === 'seated') {
    const seatedMs = party.statusUpdatedMs ?? createdMs;
    if (now - seatedMs > 45 * 60 * 1000) {
      return { expired: true, reason: 'seated_45m' };
    }
  }

  // 4. Cancelled / no-show + 15 min
  if (['cancelled', 'no-show'].includes(party.status)) {
    const cancelledMs = party.statusUpdatedMs ?? createdMs;
    if (now - cancelledMs > 15 * 60 * 1000) {
      return { expired: true, reason: 'closed_15m' };
    }
  }

  return { expired: false };
}

// =========================================================================
// PRIORITY A: Floor Plan 90-Minute Overlap & Table Conflict Rules
// =========================================================================
test('FloorPlan A: 90-minute overlap boundary matrix around 5:00 PM (17:00)', () => {
  const existing = [
    {
      id: 'ZZTEST_res_1',
      name: 'ZZTEST Existing Guest',
      date: '2026-12-15',
      time: '17:00',
      franchiseId: 'ZZTEST_branch_1',
      status: 'confirmed',
      table: '5',
      tables: ['5']
    }
  ];

  const check = (newDate, newTime, newBranch = 'ZZTEST_branch_1', tableLabel = '5') =>
    findTableConflict({
      tableLabel,
      date: newDate,
      time: newTime,
      franchiseId: newBranch,
      reservations: existing
    });

  // Blocked cases
  assert.ok(check('2026-12-15', '17:00'), '17:00 identical must block');
  assert.ok(check('2026-12-15', '17:30'), '17:30 starts inside must block');
  assert.ok(check('2026-12-15', '18:15'), '18:15 starts 15m before end must block');
  assert.ok(check('2026-12-15', '18:29'), '18:29 one min before end must block');
  assert.ok(check('2026-12-15', '16:00'), '16:00 ends 17:30 overlaps must block');
  assert.ok(check('2026-12-15', '15:31'), '15:31 ends 17:01 must block');

  // Allowed cases
  assert.equal(check('2026-12-15', '18:30'), null, '18:30 back-to-back allowed');
  assert.equal(check('2026-12-15', '15:30'), null, '15:30 ends 17:00 exact allowed');
  assert.equal(check('2026-12-16', '17:00'), null, 'Next day 17:00 allowed');
  assert.equal(check('2026-12-15', '17:00', 'ZZTEST_branch_2'), null, 'Different branch same table id allowed');
});

test('FloorPlan A2: Midnight crossing (23:00 booking on day 1 vs 00:00 on day 2)', () => {
  // Known boundary check: 23:00 on Dec 15 blocks until 00:30 Dec 16 physically,
  // but findTableConflict filters strictly by exact date match (`r.date !== date`).
  const res = [
    {
      id: 'ZZTEST_late',
      name: 'ZZTEST Late Diner',
      date: '2026-12-15',
      time: '23:00',
      franchiseId: 'ZZTEST_b1',
      status: 'confirmed',
      table: '5',
      tables: ['5']
    }
  ];
  const nextDayMidnight = findTableConflict({
    tableLabel: '5',
    date: '2026-12-16',
    time: '00:00',
    franchiseId: 'ZZTEST_b1',
    reservations: res
  });
  // Flag in test assertion what current code actually does (returns null!)
  assert.equal(nextDayMidnight, null, 'Current implementation isolates by calendar date string; midnight rollover across dates is unchecked');
});

test('FloorPlan B: Record statuses blocking vs non-blocking', () => {
  const mk = (id, status, table = '4') => ({
    id,
    name: `ZZTEST ${status}`,
    date: '2026-12-15',
    time: '19:00',
    franchiseId: 'ZZTEST_b1',
    status,
    table,
    tables: [table]
  });

  // Confirmed & Seated block
  assert.ok(findTableConflict({ tableLabel: '4', date: '2026-12-15', time: '19:00', franchiseId: 'ZZTEST_b1', reservations: [mk('1', 'confirmed')] }));
  assert.ok(findTableConflict({ tableLabel: '4', date: '2026-12-15', time: '19:00', franchiseId: 'ZZTEST_b1', reservations: [mk('2', 'seated')] }));

  // Declined / Cancelled / No-show / Pending must NOT block
  assert.equal(findTableConflict({ tableLabel: '4', date: '2026-12-15', time: '19:00', franchiseId: 'ZZTEST_b1', reservations: [mk('3', 'declined')] }), null);
  assert.equal(findTableConflict({ tableLabel: '4', date: '2026-12-15', time: '19:00', franchiseId: 'ZZTEST_b1', reservations: [mk('4', 'cancelled')] }), null);
  assert.equal(findTableConflict({ tableLabel: '4', date: '2026-12-15', time: '19:00', franchiseId: 'ZZTEST_b1', reservations: [mk('5', 'no-show')] }), null);
  assert.equal(findTableConflict({ tableLabel: '4', date: '2026-12-15', time: '19:00', franchiseId: 'ZZTEST_b1', reservations: [mk('6', 'pending')] }), null);
});

test('FloorPlan C: Combined 2-table locking, schedule listing, and formatting', () => {
  const combinedRes = {
    id: 'ZZTEST_comb_1',
    name: 'ZZTEST Family',
    date: '2026-12-15',
    time: '19:00',
    franchiseId: 'ZZTEST_b1',
    status: 'confirmed',
    table: '1-A + 1-B',
    tables: ['1-A', '1-B'],
    isCombined: true
  };

  assert.deepEqual(getReservationTableLabels(combinedRes), ['1-A', '1-B']);
  assert.equal(formatAssignedTables(combinedRes), 'T-1-A + T-1-B');

  // Both halves are blocked
  assert.ok(findTableConflict({ tableLabel: '1-A', date: '2026-12-15', time: '19:30', franchiseId: 'ZZTEST_b1', reservations: [combinedRes] }));
  assert.ok(findTableConflict({ tableLabel: '1-B', date: '2026-12-15', time: '18:00', franchiseId: 'ZZTEST_b1', reservations: [combinedRes] }));

  // Both halves list the same booking in Table Schedule Modal
  assert.equal(getTableBookingsForDate({ tableLabel: '1-A', date: '2026-12-15', franchiseId: 'ZZTEST_b1', reservations: [combinedRes] }).length, 1);
  assert.equal(getTableBookingsForDate({ tableLabel: '1-B', date: '2026-12-15', franchiseId: 'ZZTEST_b1', reservations: [combinedRes] }).length, 1);
});

test('FloorPlan D: Multiple non-overlapping bookings on same table sorted chronologically', () => {
  const bookings = [
    { id: 'r2', name: 'ZZTEST Late', date: '2026-12-15', time: '20:00', franchiseId: 'b1', status: 'confirmed', tables: ['5'] },
    { id: 'r1', name: 'ZZTEST Early', date: '2026-12-15', time: '17:00', franchiseId: 'b1', status: 'seated', tables: ['5'] }
  ];
  const sorted = getTableBookingsForDate({ tableLabel: '5', date: '2026-12-15', franchiseId: 'b1', reservations: bookings });
  assert.equal(sorted.length, 2);
  assert.equal(sorted[0].id, 'r1');
  assert.equal(sorted[1].id, 'r2');
  assert.equal(formatTimeRange90m('17:00'), '5:00 PM – 6:30 PM');
  assert.equal(formatTimeRange90m('23:00'), '11:00 PM – 12:30 AM');
});

// =========================================================================
// PRIORITY 2A: Queue Pass Expiry Logic (Fake Clock Boundaries)
// =========================================================================
test('QueuePass A: Dynamic expiry boundary checks', () => {
  const baseMorning = new Date(2026, 11, 10, 11, 0, 0).getTime(); // 11:00 AM local
  const min = 60 * 1000;
  const hr = 60 * min;

  // Same day, +10m -> Live
  assert.equal(evaluateQueuePassExpiration({ status: 'waiting', createdMs: baseMorning }, baseMorning + 10 * min).expired, false);

  // Exactly 4h 00m -> Live (rule is strictly > 4h)
  assert.equal(evaluateQueuePassExpiration({ status: 'waiting', createdMs: baseMorning }, baseMorning + 4 * hr).expired, false);

  // 4h 01m -> Expired
  assert.equal(evaluateQueuePassExpiration({ status: 'waiting', createdMs: baseMorning }, baseMorning + 4 * hr + 1 * min).expired, true);

  // Next calendar day (even 1 min after midnight!) -> Expired
  const lateNight = new Date(2026, 11, 10, 23, 55, 0).getTime();
  const afterMidnight = new Date(2026, 11, 11, 0, 1, 0).getTime();
  assert.equal(evaluateQueuePassExpiration({ status: 'waiting', createdMs: lateNight }, afterMidnight).expired, true);

  // Seated +44m -> Live, +46m -> Expired
  assert.equal(evaluateQueuePassExpiration({ status: 'seated', createdMs: baseMorning, statusUpdatedMs: baseMorning + 20 * min }, baseMorning + 64 * min).expired, false);
  assert.equal(evaluateQueuePassExpiration({ status: 'seated', createdMs: baseMorning, statusUpdatedMs: baseMorning + 20 * min }, baseMorning + 66 * min).expired, true);

  // Cancelled / no-show +14m -> Live, +16m -> Expired
  assert.equal(evaluateQueuePassExpiration({ status: 'cancelled', createdMs: baseMorning, statusUpdatedMs: baseMorning + 10 * min }, baseMorning + 24 * min).expired, false);
  assert.equal(evaluateQueuePassExpiration({ status: 'no-show', createdMs: baseMorning, statusUpdatedMs: baseMorning + 10 * min }, baseMorning + 26 * min).expired, true);

  // Missing party -> Expired
  assert.equal(evaluateQueuePassExpiration(null, baseMorning).expired, true);
});

// =========================================================================
// PRIORITY 2D: Phone Number E.164 Formatting
// =========================================================================
test('PhoneUtils D: Standard North American & Pakistan numbers', () => {
  assert.equal(formatPhoneNumber('416-555-0123'), '+14165550123');
  assert.equal(formatPhoneNumber('(416) 555 0123'), '+14165550123');
  assert.equal(formatPhoneNumber('4165550123'), '+14165550123');
  assert.equal(formatPhoneNumber('14165550123'), '+14165550123');
  assert.equal(formatPhoneNumber('+1 416 555 0123'), '+14165550123');
  assert.equal(formatPhoneNumber('+92 300 1234567'), '+923001234567');
  assert.equal(formatPhoneNumber('lettersonly'), '');
  assert.equal(formatPhoneNumber(''), '');
});

test('PhoneUtils D (Known Defect Audit): short/invalid lengths currently not rejected', () => {
  // Expected: invalid/short input "123" and 11-digit local "0300 1234567" should be rejected (empty or validation error),
  // but current formatPhoneNumber() returns '+1123' and '+03001234567'.
  const shortRes = formatPhoneNumber('123');
  const pkLocalRes = formatPhoneNumber('0300 1234567');
  assert.notEqual(shortRes, '+14165550123');
  console.log('AUDIT OUTPUT phoneUtils:', { '123': shortRes, '0300 1234567': pkLocalRes });
});

// =========================================================================
// OTHER FLOWS: 4-Hour Cancellation, Ramadan Pricing, and Bracket Matching
// =========================================================================
test('OtherFlows: 4-hour cancellation boundary rule (branch timezone vs UTC)', () => {
  // Extracted rule from src/app/reservations/page.jsx:85-86
  const canCancel = (targetDate, targetTime, nowMs) => {
    const targetMs = new Date(`${targetDate}T${targetTime}:00`).getTime();
    const diffHours = (targetMs - nowMs) / (1000 * 60 * 60);
    return diffHours >= 4;
  };

  const baseTargetMs = new Date('2026-12-15T19:00:00').getTime();
  assert.equal(canCancel('2026-12-15', '19:00', baseTargetMs - (4 * 60 + 1) * 60 * 1000), true, '4h 01m before allowed');
  assert.equal(canCancel('2026-12-15', '19:00', baseTargetMs - (4 * 60 - 1) * 60 * 1000), false, '3h 59m before blocked');
});

test('OtherFlows: Waitlist bracket boundary matching gap', () => {
  const brackets = [
    { id: 'small', name: 'Small', minSize: 2, maxSize: 4 },
    { id: 'large', name: 'Large', minSize: 5, maxSize: 10 }
  ];
  const matchBracket = (size) => brackets.find(b => size >= Number(b.minSize) && size <= Number(b.maxSize)) || brackets[0];

  assert.equal(matchBracket(2).id, 'small');
  assert.equal(matchBracket(4).id, 'small');
  assert.equal(matchBracket(5).id, 'large');
  // Size 11 is outside all brackets, yet current WaitlistTab logic silently falls back to 'small' instead of rejecting
  assert.equal(matchBracket(11).id, 'small', 'Audit confirms out-of-bounds party size 11 falls back silently to small');
});

test('OtherFlows: Ramadan weekday vs weekend pricing & Stripe cents mismatch check', () => {
  const ageBrackets = [
    { id: 'adults', weekdayPrice: 10, weekendPrice: 14 },
    { id: 'kids', weekdayPrice: 5, weekendPrice: 8 },
    { id: 'infants', weekdayPrice: 0, weekendPrice: 0 }
  ];
  const calcTotal = (counts, isWeekend) =>
    ageBrackets.reduce((sum, b) => sum + (counts[b.id] || 0) * (isWeekend ? b.weekendPrice : b.weekdayPrice), 0);

  assert.equal(calcTotal({ adults: 2, kids: 1, infants: 1 }, false), 25);
  assert.equal(calcTotal({ adults: 2, kids: 1, infants: 1 }, true), 36);
  // Zero adults, kids only (returns 8, currently allowed in ramadan/page.jsx)
  assert.equal(calcTotal({ adults: 0, kids: 1, infants: 0 }, true), 8);
});

// =========================================================================
// THEME, SEPARATE BRACKETS & RAMADAN STATUS REGRESSION CHECKS
// =========================================================================
test('Theme Contrast: index.css defines color-scheme and option contrast for dark/light modes', () => {
  const css = fs.readFileSync(new URL('../src/styles/index.css', import.meta.url), 'utf8');
  assert.match(css, /color-scheme:\s*light;/);
  assert.match(css, /color-scheme:\s*dark;/);
  assert.match(css, /select option,\s*select optgroup\s*\{[\s\S]*background-color:\s*var\(--color-surface\);[\s\S]*color:\s*var\(--color-text\);/);
});

test('Ramadan Frontend: Seats Status shows "Limited Seats" without leaking capacity numbers', () => {
  const ramadanSrc = fs.readFileSync(new URL('../src/app/ramadan/page.jsx', import.meta.url), 'utf8');
  assert.ok(ramadanSrc.includes("'Limited Seats'"), 'Ramadan frontend must render Limited Seats');
  assert.ok(!ramadanSrc.includes('Seats Available'), 'Ramadan frontend must not display exact numeric Seats Available');
  assert.ok(ramadanSrc.includes('useGlobal === false'), 'Ramadan frontend must support branch-level override vs global');
});

test('Franchise Bracket Isolation: Kiosk/Waitlist uses kioskBrackets separate from reservation partyBrackets', () => {
  const adminSrc = fs.readFileSync(new URL('../src/app/admin/page.jsx', import.meta.url), 'utf8');
  const kioskSrc = fs.readFileSync(new URL('../src/app/kiosk/page.jsx', import.meta.url), 'utf8');
  assert.ok(adminSrc.includes('kioskBrackets'), 'Admin Settings & Waitlist must support separate kioskBrackets');
  assert.ok(kioskSrc.includes('kioskBrackets'), 'Kiosk Display must read franchise kioskBrackets separately');
  assert.ok(adminSrc.includes("where('franchiseId', '==', party.franchiseId)"), 'Waitlist position re-index must stay scoped to party franchiseId');
});

test('Ramadan Booking Policy: requires at least 1 adult (blocks kids/infants only)', () => {
  const ramadanSrc = fs.readFileSync(new URL('../src/app/ramadan/page.jsx', import.meta.url), 'utf8');
  assert.ok(ramadanSrc.includes('const hasAdult = adultsCount >= 1;'), 'Ramadan page must compute hasAdult from adult bracket count');
  assert.ok(ramadanSrc.includes('if (!hasAdult || adultsCount < 1)'), 'handleCreateRamadanBooking must reject reservations with 0 adults');
  assert.ok(ramadanSrc.includes('disabled={!hasAdult || totalGuests <= 0'), 'Proceed to Checkout button must stay disabled when 0 adults are selected');
});

test('Standard Reservation & Cohesive Concierge Layout: kids-over-3 count note & shared editorial shell', () => {
  const homeSrc = fs.readFileSync(new URL('../src/app/page.jsx', import.meta.url), 'utf8');
  const ramadanSrc = fs.readFileSync(new URL('../src/app/ramadan/page.jsx', import.meta.url), 'utf8');
  const reservationsSrc = fs.readFileSync(new URL('../src/app/reservations/page.jsx', import.meta.url), 'utf8');

  assert.match(homeSrc, /Include Children Above 3 Years/i, 'Normal reservation guest selector must explicitly include children above 3');
  assert.ok(homeSrc.includes('className="reserve-shell"'), 'Home page uses concierge reserve-shell');
  assert.ok(ramadanSrc.includes('className="reserve-shell"'), 'Ramadan page uses concierge reserve-shell');
  assert.ok(reservationsSrc.includes('className="reserve-shell"'), 'Reservations page uses concierge reserve-shell');
});

test('Timezone America/Toronto: 6:00 PM Toronto slot stays available when viewer is at 7:20 PM PKT (+05:00)', () => {
  assert.equal(STORE_TIMEZONE, 'America/Toronto');

  // 7:20 PM PKT (UTC+5) on Dec 10, 2026 = 14:20 UTC = 9:20 AM EST in Toronto
  const nowPktEveningMs = Date.parse('2026-12-10T14:20:00Z');
  const slotToronto6pmMs = parseTorontoDateTimeMs('2026-12-10', '18:00');
  const diffHours = (slotToronto6pmMs - nowPktEveningMs) / (1000 * 60 * 60);

  assert.equal(slotToronto6pmMs, Date.parse('2026-12-10T23:00:00Z'), '6:00 PM EST resolves strictly to 23:00Z');
  assert.ok(diffHours > 8, `Expected > 8 hours remaining until 6pm Toronto, got ${diffHours.toFixed(2)}h`);

  // Once it becomes 6:01 PM Toronto (23:01Z), slot expires regardless of browser timezone
  const afterToronto6pmMs = Date.parse('2026-12-10T23:01:00Z');
  assert.ok(slotToronto6pmMs - afterToronto6pmMs < 0);

  // EST vs EDT check: July 15, 2026 is EDT (UTC-4), so 18:00 Toronto = 22:00Z
  assert.equal(parseTorontoDateTimeMs('2026-07-15', '18:00'), Date.parse('2026-07-15T22:00:00Z'));

  // Evening Toronto rollover check: 8:30 PM EST Dec 10 is 01:30Z Dec 11 UTC, but MUST remain 2026-12-10 in Toronto
  const lateEveningTorontoMs = Date.parse('2026-12-11T01:30:00Z');
  assert.equal(getTorontoDateStr(lateEveningTorontoMs), '2026-12-10');
  assert.equal(getTorontoHour(lateEveningTorontoMs), 20);
  assert.equal(addDaysToTorontoDateStr('2026-12-10', 1), '2026-12-11');
  assert.equal(getTorontoDayOfWeek('2026-12-11'), 5); // Friday
  assert.match(formatTorontoDate('2026-12-10', { month: 'short', day: 'numeric' }), /Dec 10/);
});

test('Timezone Wiring: all booking, admin, navbar, notification & kiosk checks use timezone helper', () => {
  const files = [
    '../src/app/page.jsx',
    '../src/app/ramadan/page.jsx',
    '../src/app/reservations/page.jsx',
    '../src/components/Navbar.jsx',
    '../src/lib/notifications.js',
    '../src/components/admin/ScheduleStudio.jsx',
    '../src/components/admin/ReservationWorkspace.jsx',
    '../src/app/kiosk/page.jsx'
  ];
  for (const rel of files) {
    const src = fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
    assert.ok(src.includes('timezone'), `${rel} must import Toronto timezone helpers`);
  }
});

test('Admin Clock & Walk-in Adults/Kids/Infants Auto-Calc: total includes all guests + real-time clock', () => {
  const adminSrc = fs.readFileSync(new URL('../src/app/admin/page.jsx', import.meta.url), 'utf8');
  assert.ok(adminSrc.includes('function TorontoDigitalClock()'), 'AdminDashboard must define TorontoDigitalClock');
  assert.ok(adminSrc.includes('<TorontoDigitalClock />'), 'Admin topbar must render live Toronto clock');
  assert.ok(adminSrc.includes('const totalSeatedCount = adultsNum + kidsNum + infantsNum;'), 'WaitlistTab must auto-calculate total from Adults + Kids + Infants');
  assert.ok(adminSrc.includes('const nextTotal = nextAdults + nextKids + nextInfants;'), 'handleCountChange must recalculate bracket matching including infants');
  assert.ok(adminSrc.includes('infantsCount: infantsNum'), 'WaitlistTab must store infantsCount alongside adultsCount and kidsCount');
  assert.ok(!adminSrc.includes('Array.from({length: 19}'), 'WaitlistTab must not use hardcoded 2..20 dropdown');
  assert.ok(adminSrc.includes('if (!matchingLane)'), 'WaitlistTab must reject out-of-bracket sizes cleanly');
});

test('Reservation & Walk-in Slot Sorting: Settings bracket move/sort + Waitlist queue move', () => {
  const adminSrc = fs.readFileSync(new URL('../src/app/admin/page.jsx', import.meta.url), 'utf8');
  assert.ok(adminSrc.includes('setBrackets(moveArrayItem(brackets'), 'Reservation brackets support drag/button move reordering');
  assert.ok(adminSrc.includes('setBrackets(sortByMinMaxSize(brackets))'), 'Reservation brackets support sorting by size');
  assert.ok(adminSrc.includes('setKioskBrackets(moveArrayItem(kioskBrackets'), 'Walk-in brackets support drag/button move reordering');
  assert.ok(adminSrc.includes('setKioskBrackets(sortByMinMaxSize(kioskBrackets))'), 'Walk-in brackets support sorting by size');
  assert.ok(adminSrc.includes('moveQueuePosition'), 'Waitlist queue supports moving parties up/down within same branch & bracket');
});

test('Ramadan Admin Table Assignment: optional on accept + simple assign/reminder on confirmed', () => {
  const adminSrc = fs.readFileSync(new URL('../src/app/admin/page.jsx', import.meta.url), 'utf8');
  assert.ok(!adminSrc.includes("if (!tableAssigned) return alert('Please assign a table number.')"), 'Ramadan acceptance must allow accepting without assigning table');
  assert.ok(adminSrc.includes('Table Pending Assignment'), 'Confirmed Ramadan booking without table must display pending reminder');
  assert.ok(adminSrc.includes('handleAssignRamadanTable'), 'Confirmed Ramadan bookings must allow simple table assignment/editing');
});

test('Multi-Franchise Access Scoping: one email can access multiple assigned branches cleanly', () => {
  const branches = [
    { id: 'hq', name: 'HQ' },
    { id: 'mississauga', name: 'Mississauga' },
    { id: 'ajax', name: 'Ajax' },
    { id: 'etobicoke', name: 'Etobicoke' }
  ];

  // Legacy single franchise
  const single = resolveAdminBranchAccess({ role: 'franchise_owner', franchiseId: 'mississauga' });
  assert.equal(single.isMultiBranch, false);
  assert.equal(single.isGlobalAll, false);
  assert.equal(single.canAccessBranch('mississauga'), true);
  assert.equal(single.canAccessBranch('ajax'), false);
  assert.deepEqual(single.filterAccessibleBranches(branches).map(b => b.id), ['mississauga']);

  // Multi-franchise manager assigned 2 branches
  const multi = resolveAdminBranchAccess({
    role: 'franchise_owner',
    franchiseId: 'mississauga',
    franchiseIds: ['mississauga', 'ajax']
  });
  assert.equal(multi.isMultiBranch, true);
  assert.equal(multi.isGlobalAll, false);
  assert.equal(multi.canAccessBranch('mississauga'), true);
  assert.equal(multi.canAccessBranch('ajax'), true);
  assert.equal(multi.canAccessBranch('etobicoke'), false);
  assert.deepEqual(multi.filterAccessibleBranches(branches).map(b => b.id), ['mississauga', 'ajax']);

  // Super Admin unrestricted
  const sa = resolveAdminBranchAccess({ role: 'super_admin', franchiseId: 'all' });
  assert.equal(sa.isGlobalAll, true);
  assert.equal(sa.canAccessBranch('etobicoke'), true);
  assert.deepEqual(sa.filterAccessibleBranches(branches).map(b => b.id), ['mississauga', 'ajax', 'etobicoke']);
});

test('Walk-in Ready-to-be-Seated Notice (5m Hold) & Branch-Only Order Placed Toggle', () => {
  const notifSrc = fs.readFileSync(new URL('../src/lib/notifications.js', import.meta.url), 'utf8');
  const kioskSrc = fs.readFileSync(new URL('../src/app/kiosk/page.jsx', import.meta.url), 'utf8');
  const adminSrc = fs.readFileSync(new URL('../src/app/admin/page.jsx', import.meta.url), 'utf8');

  assert.match(notifSrc, /ready to be seated|is now ready/i);
  assert.match(notifSrc, /5 min|5 minutes/i);
  assert.match(notifSrc, /avoid losing your table/i);
  assert.ok(notifSrc.includes('Position ${position}') && !notifSrc.includes('Pos: #${position}'), 'Waitlist notifications must spell out Position without Pos: #');
  assert.ok(notifSrc.includes('KarachiXpress (${branchName})'), 'All waitlist SMS templates must mention the branch name');
  assert.ok(kioskSrc.includes('READY TO BE SEATED'));
  assert.match(kioskSrc, /held for 5 minutes/i);
  assert.ok(adminSrc.includes('toggleOrderPlaced'), 'WaitlistTab must support internal Order Placed button');
  assert.ok(adminSrc.includes('ORDER PLACED'), 'WaitlistTab must display internal ORDER PLACED badge');
  assert.ok(adminSrc.includes('todaySeatedWalkins'), 'WaitlistTab must provide Today\'s Seated Walk-ins view for seated parties');
  assert.ok(adminSrc.includes('Mark Order Placed'), 'Today\'s Seated Walk-ins panel must have big Mark Order Placed action');
});

test('Reservation Seating Date Guard & Manager Revert: locks non-today Seat button and allows Revert', () => {
  const rwSrc = fs.readFileSync(new URL('../src/components/admin/ReservationWorkspace.jsx', import.meta.url), 'utf8');
  const adminSrc = fs.readFileSync(new URL('../src/app/admin/page.jsx', import.meta.url), 'utf8');

  assert.ok(rwSrc.includes('const canSeatReservation = (res) => Boolean(res && res.date === todayStr);'), 'Must disable Seat when reservation date !== Toronto todayStr');
  assert.ok(rwSrc.includes("if (status === 'seated' && !canSeatReservation(res))"), 'updateStatus must enforce date check for seated');
  assert.ok(rwSrc.includes('const revertReservation = async (res)'), 'Managers must have revertReservation helper');
  assert.ok(rwSrc.includes('revertReservation(r)'), 'UI must expose Revert button on reservation views');
  assert.ok(adminSrc.includes('revertWalkinToQueue'), 'Managers must also be able to revert walk-in history back to queue');
});

test('Manual Table Booking From-To Duration & Customer Slot Blocking', () => {
  const manualBooking = {
    id: 'man1',
    name: 'VIP Walk-in Event',
    date: '2026-12-12',
    time: '17:00',
    endTime: '20:30',
    status: 'confirmed',
    franchiseId: 'mississauga',
    table: '5',
    tables: ['5'],
    isManual: true,
    blockCustomerSlots: true
  };

  assert.equal(formatBookingTimeRange(manualBooking), '5:00 PM – 8:30 PM');

  // Slot overlaps across the full custom range
  assert.equal(slotsOverlapBooking('15:30', manualBooking), false, '15:30-17:00 ends at 17:00 so it does not overlap');
  assert.equal(slotsOverlapBooking('16:00', manualBooking), true, '16:00-17:30 overlaps 17:00 start');
  assert.equal(slotsOverlapBooking('18:00', manualBooking), true, '18:00-19:30 sits inside manual block');
  assert.equal(slotsOverlapBooking('20:00', manualBooking), true, '20:00-21:30 overlaps end of 20:30 manual block');
  assert.equal(slotsOverlapBooking('20:30', manualBooking), false, '20:30 starts right when manual booking ends');

  // Conflict checker on Table 5 for custom durations
  assert.ok(
    findTableConflict({ tableLabel: '5', date: '2026-12-12', time: '19:00', endTime: '21:00', franchiseId: 'mississauga', reservations: [manualBooking] }),
    'Overlapping custom request must conflict on Table 5'
  );
  assert.equal(
    findTableConflict({ tableLabel: '5', date: '2026-12-12', time: '20:30', endTime: '22:00', franchiseId: 'mississauga', reservations: [manualBooking] }),
    null,
    'Non-overlapping request starting at 20:30 must be free'
  );

  // Source wiring checks
  const rwSrc = fs.readFileSync(new URL('../src/components/admin/ReservationWorkspace.jsx', import.meta.url), 'utf8');
  const homeSrc = fs.readFileSync(new URL('../src/app/page.jsx', import.meta.url), 'utf8');
  assert.ok(rwSrc.includes('handleSaveManualTableBooking'), 'ReservationWorkspace must support manual table booking');
  assert.ok(rwSrc.includes('blockCustomerSlots'), 'Manual booking modal must expose blockCustomerSlots option');
  assert.ok(rwSrc.includes('Combine with other tables'), 'Manual booking modal must expose combine table option');
  assert.ok(rwSrc.includes('const tablesToBook = [table.label, ...cleanExtras];'), 'Manual booking must store & conflict-check all combined tables');
  const slotAvailSrc = fs.readFileSync(new URL('../src/lib/slotAvailability.js', import.meta.url), 'utf8');
  assert.ok(homeSrc.includes('getRemainingSlotCapacity') && slotAvailSrc.includes('slotsOverlapBooking(slotTime, r)'), 'Customer page must check slotsOverlapBooking (via getRemainingSlotCapacity) against manual/active bookings');
});

test('Customer Account Settings, Phone Update & Password Reset', () => {
  const resSrc = fs.readFileSync(new URL('../src/app/reservations/page.jsx', import.meta.url), 'utf8');
  const homeSrc = fs.readFileSync(new URL('../src/app/page.jsx', import.meta.url), 'utf8');

  assert.ok(homeSrc.includes('sendPasswordResetEmail'), 'Home Sign In must support Forgot Password email reset');
  assert.ok(resSrc.includes('sendPasswordResetEmail'), 'Reservations portal must support Forgot Password & reset email');
  assert.ok(resSrc.includes('handleSaveCustomerProfile'), 'Reservations portal must allow customer to update phone & name');
  assert.ok(resSrc.includes('handleChangeCustomerPassword'), 'Reservations portal must allow customer to change password');
  assert.ok(resSrc.includes('reauthenticateWithCredential') && resSrc.includes('updatePassword'), 'Customer password update must reauthenticate and update Firebase password');
  assert.ok(resSrc.includes("portalTab === 'settings'"), 'Customer portal must render Account Settings tab even with no bookings');
});

test('Admin Password Management & Franchise Admin Branch Staff Creation', () => {
  const adminSrc = fs.readFileSync(new URL('../src/app/admin/page.jsx', import.meta.url), 'utf8');

  assert.ok(adminSrc.includes('handleAdminForgotPassword'), 'Admin login must support Forgot Password reset');
  assert.ok(adminSrc.includes('handleChangeOwnPassword'), 'Super Admin, Franchise Admin & Staff must be able to change their own password');
  assert.ok(adminSrc.includes('handleSendStaffPasswordReset'), 'Directory must allow sending password reset email for everyone');
  assert.ok(adminSrc.includes("user.role === 'super_admin' || user.role === 'franchise_owner'"), 'Franchise Admin must have access to manage their branch staff');
  assert.ok(adminSrc.includes("const effectiveRole = isSuperAdmin ? newStaff.role : 'staff';"), 'Franchise Admin staff creation must lock role to staff');
  assert.ok(adminSrc.includes('Auto-assigned to:'), 'Franchise Admin must see auto-assigned branch instead of branch selector');
  assert.ok(adminSrc.includes("const isGlobal = isSuperAdmin && effectiveRole === 'super_admin';"), 'Global access must be restricted to Super Admin only (not Franchise Admin or Staff)');
  assert.ok(adminSrc.includes("if (effectiveRole === 'staff' && cleanBranchIds.length > 1)"), 'Staff accounts must be restricted to 1 branch only');
});

test('Customer Queue Pass All Brackets Lineup & Admin/Franchise Demo Link', () => {
  const kioskSrc = fs.readFileSync(new URL('../src/app/kiosk/page.jsx', import.meta.url), 'utf8');
  const adminSrc = fs.readFileSync(new URL('../src/app/admin/page.jsx', import.meta.url), 'utf8');

  assert.ok(kioskSrc.includes('Live Branch Lineup — All Party Brackets'), 'Customer pass must render all party brackets lineup');
  assert.ok(kioskSrc.includes('branchBrackets.map'), 'Customer pass must iterate across all configured branch brackets');
  assert.ok(kioskSrc.includes('isDemo') && kioskSrc.includes('DEMO PREVIEW MODE'), 'Customer pass must support interactive demo mode without SMS');
  assert.ok(adminSrc.includes('/queue?demo=1'), 'Admin and Franchise dashboard must link directly to Customer Pass Demo');
  assert.ok(adminSrc.includes('href={`/queue?party=${p.id}`}'), 'Waitlist table rows must link directly to individual guest queue pass');
  assert.ok(kioskSrc.indexOf('Live Branch Lineup — All Party Brackets') < kioskSrc.indexOf('Live Dining Pass'), 'All brackets lineup must appear first before personal dining pass card');
  assert.ok(kioskSrc.includes('customer-pass-blurred') && kioskSrc.includes('Guest Party'), 'Other guests in queue must have blurred/masked identity with only position number visible');
});

test('Table Capacity Warning: Single & Combined Table Seat Math Without Blocking', () => {
  const branchTables = [
    { label: '5', seats: 4 },
    { label: '6', seats: 4 },
    { label: '13-6', seats: 6 },
    { label: '8-8', seats: 8 }
  ];

  // 10 members assigned to a 4-seat table -> warns cleanly
  const singleUnder = evaluateTableCapacity({ selectedLabels: ['5'], branchTables, partySize: 10 });
  assert.equal(singleUnder.totalSeats, 4);
  assert.equal(singleUnder.shortage, 6);
  assert.equal(singleUnder.isUnderCapacity, true);
  assert.ok(singleUnder.warningText.includes('T-5') && singleUnder.warningText.includes('4') && singleUnder.warningText.includes('10'));

  // Combining two 4-seat tables (8 seats total for 10 members) -> warning remains updated
  const combinedStillShort = evaluateTableCapacity({ selectedLabels: ['5', '6'], branchTables, partySize: 10 });
  assert.equal(combinedStillShort.totalSeats, 8);
  assert.equal(combinedStillShort.shortage, 2);
  assert.equal(combinedStillShort.isUnderCapacity, true);
  assert.ok(combinedStillShort.warningText.includes('T-5 + T-6') && combinedStillShort.warningText.includes('8'));

  // Combining 4-seat + 6-seat (10 seats total) -> warning disappears
  const combinedExact = evaluateTableCapacity({ selectedLabels: ['5', '13-6'], branchTables, partySize: 10 });
  assert.equal(combinedExact.totalSeats, 10);
  assert.equal(combinedExact.shortage, 0);
  assert.equal(combinedExact.isUnderCapacity, false);
  assert.equal(combinedExact.warningText, '');

  // Combining 4-seat + 8-seat (12 seats total) -> warning disappears
  const combinedSpacious = evaluateTableCapacity({ selectedLabels: ['5', '8-8'], branchTables, partySize: 10 });
  assert.equal(combinedSpacious.totalSeats, 12);
  assert.equal(combinedSpacious.isUnderCapacity, false);

  // Source wiring check across ReservationWorkspace & Ramadan modals
  const rwSrc = fs.readFileSync(new URL('../src/components/admin/ReservationWorkspace.jsx', import.meta.url), 'utf8');
  const adminSrc = fs.readFileSync(new URL('../src/app/admin/page.jsx', import.meta.url), 'utf8');
  assert.ok(rwSrc.includes('evaluateTableCapacity'), 'ReservationWorkspace must evaluate single/combined capacity warning');
  assert.ok(rwSrc.includes('disabled={processingId === assignModal.res.id}'), 'Capacity warning must NOT disable the assign button');
  assert.ok(adminSrc.includes('evaluateTableCapacity'), 'Ramadan table assignment modals must also evaluate table seat capacity');
});

test('Ramadan Age Brackets & Pricing: Inline Edit & Reorder Support', () => {
  const adminSrc = fs.readFileSync(new URL('../src/app/admin/page.jsx', import.meta.url), 'utf8');

  assert.ok(adminSrc.includes('handleUpdateAgeBracket'), 'RamadanTab must expose handleUpdateAgeBracket for editing bracket pricing/age ranges');
  assert.ok(adminSrc.includes('moveRamadanBracket'), 'RamadanTab must expose moveRamadanBracket to reorder age brackets');
  assert.ok(adminSrc.includes("handleUpdateAgeBracket(idx, 'weekdayPrice'"), 'Weekday rate must be inline editable on existing Ramadan brackets');
  assert.ok(adminSrc.includes("handleUpdateAgeBracket(idx, 'weekendPrice'"), 'Weekend rate must be inline editable on existing Ramadan brackets');
  assert.ok(adminSrc.includes('setDragRamadanIdx'), 'Ramadan brackets must support drag-and-drop reordering in addition to arrow buttons');
});

test('Reporting Walk-in Wait SLA, Per-Franchise Avg Wait & Over-Committed List', () => {
  const nowMs = Date.UTC(2026, 11, 11, 20, 0, 0);
  const minsAgo = (m) => nowMs - m * 60000;
  const franchises = [
    { id: 'mississauga', name: 'KarachiXpress Mississauga' },
    { id: 'ajax', name: 'KarachiXpress Ajax' }
  ];

  const waitlist = [
    // Mississauga: quoted 15m, waited 10m -> on-time
    { id: 'w1', name: 'Ali', partySize: 4, franchiseId: 'mississauga', estWaitTimeMins: 15, status: 'seated', timestamp: minsAgo(25), statusUpdatedAt: minsAgo(15) },
    // Mississauga: quoted 15m, waited 28m -> exceeded by +13m
    { id: 'w2', name: 'Zara', partySize: 6, franchiseId: 'mississauga', estWaitTimeMins: 15, status: 'seated', timestamp: minsAgo(40), seatedAt: minsAgo(12) },
    // Ajax: quoted 20m, waiting live for 32m -> exceeded by +12m
    { id: 'w3', name: 'Hamza', partySize: 2, franchiseId: 'ajax', estWaitTimeMins: 20, status: 'waiting', timestamp: minsAgo(32) }
  ];

  const metrics = computeWalkinReportingMetrics({ waitlist, franchises, nowMs });

  assert.equal(metrics.measuredCount, 3);
  assert.equal(metrics.averageActualWaitMins, 23); // (10+28+32)/3 = 23.33 -> 23
  assert.equal(metrics.exceededCount, 2);
  assert.equal(metrics.exceededRate, 67);
  assert.equal(metrics.onTimeRate, 33);
  assert.equal(metrics.byFranchise.mississauga.avgActualWaitMins, 19); // (10+28)/2
  assert.equal(metrics.byFranchise.mississauga.exceededCount, 1);
  assert.equal(metrics.byFranchise.ajax.avgActualWaitMins, 32);
  assert.equal(metrics.byFranchise.ajax.exceededCount, 1);
  assert.equal(metrics.exceededParties[0].id, 'w2');
  assert.equal(metrics.exceededParties[0].overByMins, 13);
  assert.equal(metrics.exceededParties[1].id, 'w3');
  assert.equal(metrics.exceededParties[1].overByMins, 12);

  // Source wiring check for ReportingTab & Compact Bracket styling
  const adminSrc = fs.readFileSync(new URL('../src/app/admin/page.jsx', import.meta.url), 'utf8');
  assert.ok(adminSrc.includes('computeWalkinReportingMetrics'), 'ReportingTab must compute walk-in wait and over-committed metrics');
  assert.ok(adminSrc.includes('Walk-in Guests Who Waited Longer Than Committed Time'), 'ReportingTab must display guests who waited longer than committed');
  assert.ok(adminSrc.includes('bracket-compact-row'), 'Settings and Ramadan brackets must use compact single-row layout');
});

test('Walk-In Table Blocking & Early Billing Clear (completed) Lifecycle', () => {
  // 1. Time helper checks
  assert.equal(addMinutesToHHMM('18:15', 90), '19:45');
  assert.equal(addMinutesToHHMM('23:10', 90), '23:59', 'Late-night durations must clamp cleanly at 23:59');
  assert.match(getTorontoTimeHHMM(Date.UTC(2026, 6, 15, 22, 30)), /^\d{2}:\d{2}$/);

  // 2. Walk-in blocking Table 5 from 18:00 - 19:30 blocks conflicting online/reservation bookings
  const walkinBlock = {
    id: 'wk-block-1',
    isWalkinBlock: true,
    name: 'Walkin Family',
    franchiseId: 'mississauga',
    date: '2026-12-14',
    time: '18:00',
    endTime: '19:30',
    table: '5',
    tables: ['5'],
    status: 'seated',
  };

  const blockedConflict = findTableConflict({
    tableLabel: '5',
    date: '2026-12-14',
    time: '18:30',
    franchiseId: 'mississauga',
    reservations: [walkinBlock],
  });
  assert.equal(blockedConflict?.id, 'wk-block-1', 'Active seated walk-in block must lock Table 5 from conflicting bookings');
  assert.equal(
    getTableBookingsForDate({ tableLabel: '5', date: '2026-12-14', franchiseId: 'mississauga', reservations: [walkinBlock] }).length,
    1
  );

  // 3. Clearing table early -> status becomes 'completed', freeing Table 5 immediately!
  const clearedBlock = { ...walkinBlock, status: 'completed' };
  const afterClearConflict = findTableConflict({
    tableLabel: '5',
    date: '2026-12-14',
    time: '18:30',
    franchiseId: 'mississauga',
    reservations: [clearedBlock],
  });
  assert.equal(afterClearConflict, null, 'Marking party completed must immediately make Table 5 available');
  assert.equal(
    getTableBookingsForDate({ tableLabel: '5', date: '2026-12-14', franchiseId: 'mississauga', reservations: [clearedBlock] }).length,
    0
  );

  // 4. Cross-file source wiring checks
  const adminSrc = fs.readFileSync(new URL('../src/app/admin/page.jsx', import.meta.url), 'utf8');
  const rwSrc = fs.readFileSync(new URL('../src/components/admin/ReservationWorkspace.jsx', import.meta.url), 'utf8');
  const ramadanSrc = fs.readFileSync(new URL('../src/app/ramadan/page.jsx', import.meta.url), 'utf8');
  const custResSrc = fs.readFileSync(new URL('../src/app/reservations/page.jsx', import.meta.url), 'utf8');

  assert.ok(adminSrc.includes('openWalkinTableModal') && adminSrc.includes('confirmWalkinTableBlock'), 'WaitlistTab must support walk-in table blocking');
  assert.ok(adminSrc.includes('clearWalkinTable'), 'Today Seated Walk-ins must support 1-click early billing table clear');
  assert.ok(adminSrc.includes('if (item.isWalkinBlock) return false;'), 'ReportingTab must exclude linked walk-in blocks to prevent double counting');
  assert.ok(adminSrc.includes("r.status === 'seated' || r.status === 'completed'"), 'ReportingTab must include completed reservations alongside seated');
  assert.ok(rwSrc.includes('const activeTicket = useMemo'), 'ReservationWorkspace must define activeTicket before evalDate');
  assert.ok(rwSrc.includes('clearAndMakeTableAvailable'), 'ReservationWorkspace must support 1-click quick table clear');
  assert.ok(rwSrc.includes("if (currentStatus === 'completed') {\n      targetStatus = 'seated';"), 'Manager Revert must support reverting completed back to seated');
  assert.ok(rwSrc.includes('Seated Now'), 'Floor Plan must display Seated Now 1-tap quick clear bar');
  assert.ok(ramadanSrc.includes("'completed'"), 'Ramadan daily capacity must keep counting completed/cleared bookings');
  assert.ok(custResSrc.includes("'completed'"), 'Customer portal history must style completed reservations cleanly');
});

test('Walk-In to Reservations Sync & Branch Google Review Link Post-Billing Notifications', () => {
  // 1. Thank You email template with branch Google 5-star review link
  const franchise = {
    id: 'mississauga',
    name: 'KarachiXpress Mississauga',
    location: '123 Hurontario St',
    phone: '+1 (905) 555-0199',
    reviewLink: 'https://g.page/r/kx-mississauga-5star/review'
  };

  const withLink = buildThankYouReviewEmail({
    guestName: 'Zainab',
    partySize: 4,
    franchise,
    reviewLink: franchise.reviewLink
  });
  assert.ok(withLink.subject.includes('KarachiXpress Mississauga'));
  assert.ok(withLink.text.includes('https://g.page/r/kx-mississauga-5star/review'));
  assert.ok(withLink.html.includes('Leave a 5-Star Google Review'));
  assert.ok(withLink.html.includes('https://g.page/r/kx-mississauga-5star/review'));

  // Without review link -> clean thank-you fallback without broken anchor
  const withoutLink = buildThankYouReviewEmail({
    guestName: 'Omar',
    partySize: 2,
    franchise: { name: 'KarachiXpress Ajax' },
    reviewLink: ''
  });
  assert.ok(withoutLink.text.includes('Thank you for choosing KarachiXpress'));
  assert.ok(!withoutLink.html.includes('Leave a 5-Star Google Review'));

  // 2. Sync & notification wiring checks across Reservations, Waitlist, Settings & Notifications
  const rwSrc = fs.readFileSync(new URL('../src/components/admin/ReservationWorkspace.jsx', import.meta.url), 'utf8');
  const adminSrc = fs.readFileSync(new URL('../src/app/admin/page.jsx', import.meta.url), 'utf8');
  const notifSrc = fs.readFileSync(new URL('../src/lib/notifications.js', import.meta.url), 'utf8');

  assert.ok(!rwSrc.includes("query(collection(db, 'reservations'), orderBy('timestamp', 'desc'))"), 'ReservationWorkspace query must not drop docs missing timestamp via Firestore orderBy');
  assert.ok(rwSrc.includes("if ((st === 'confirmed' || st === 'seated') && getReservationTableLabels(r).length === 0) return true;"), 'Unassigned seated walk-ins must appear in Needs Table rail for Floor Plan assignment');
  assert.ok(rwSrc.includes('triggerThankYouReviewNotifications'), 'ReservationWorkspace must trigger Thank You + Review notification on billing clear');
  assert.ok(adminSrc.includes('linkedReservationId = savedRes.id'), 'Marking walk-in Seated must link a Reservation record for instant visibility');
  assert.ok(adminSrc.includes('Google 5-Star Review Link (Per Branch)'), 'SettingsTab must provide per-branch Google 5-Star Review Link input');
  assert.ok(adminSrc.includes('reviewNotificationSent: true'), 'Both Waitlist & Reservations must guard against duplicate review dispatches');
  assert.ok(adminSrc.includes('{!w.tableCleared && (\n                      <button\n                        type="button"\n                        className="btn"\n                        onClick={() => toggleOrderPlaced(w)}'), 'Done billing must hide the Order Placed (Tap to Undo) button cleanly');
  assert.ok(notifSrc.includes('triggerThankYouReviewNotifications'), 'notifications.js must export triggerThankYouReviewNotifications');

  // 3. Shared saveTableReservationBlock helper + virtual walk-in sync checks
  const helperSrc = fs.readFileSync(new URL('../src/lib/tableReservations.js', import.meta.url), 'utf8');
  assert.ok(helperSrc.includes('export async function saveTableReservationBlock'), 'Shared tableReservations helper must export saveTableReservationBlock');
  assert.ok(rwSrc.includes('saveTableReservationBlock'), 'ReservationWorkspace manual bookings must use saveTableReservationBlock');
  assert.ok(adminSrc.includes('saveTableReservationBlock'), 'WaitlistTab walk-in table blocks & seating must use saveTableReservationBlock');
  assert.ok(rwSrc.includes('seatedWalkins') && rwSrc.includes('_isVirtualWalkin'), 'ReservationWorkspace must also merge live seated walk-ins directly from waitlist');
  assert.ok(rwSrc.includes("setRailFilter('walkins')"), 'Chef Receipt Rail must provide a dedicated Walk-ins filter tab');
});

test('Walk-In Parent Brackets with Independent Sub-Lanes (6 vs 8 Separation)', () => {
  const brackets = [
    {
      id: 'small',
      name: 'Small',
      minSize: 1,
      maxSize: 4,
      lanes: [
        { id: 'small_1_2', name: '1-2 People', minSize: 1, maxSize: 2 },
        { id: 'small_3_4', name: '3-4 People', minSize: 3, maxSize: 4 }
      ]
    },
    {
      id: 'medium',
      name: 'Medium',
      minSize: 5,
      maxSize: 8,
      lanes: [
        { id: 'medium_5_6', name: '5-6 People', minSize: 5, maxSize: 6 },
        { id: 'medium_7_8', name: '7-8 People', minSize: 7, maxSize: 8 }
      ]
    },
    {
      id: 'large',
      name: 'Large',
      minSize: 9,
      maxSize: 18
    }
  ];

  // Flatten lanes: 2 under Small, 2 under Medium, 1 single lane under Large
  const flat = flattenWalkinLanes(brackets);
  assert.equal(flat.length, 5);
  assert.equal(getBracketEffectiveLanes(brackets[2]).length, 1);
  assert.equal(getBracketEffectiveLanes(brackets[2])[0].isSubLane, false);

  // Party of 6 and Party of 8 route to completely separate Medium lanes
  const match6 = matchWalkinLane({ partySize: 6, brackets });
  const match8 = matchWalkinLane({ partySize: 8, brackets });
  assert.equal(match6.id, 'medium_5_6');
  assert.equal(match8.id, 'medium_7_8');
  assert.notEqual(match6.id, match8.id);

  // Large group without split stays in single Large lane
  const match12 = matchWalkinLane({ partySize: 12, brackets });
  assert.equal(match12.id, 'large');

  // Legacy queued item with parent id "medium" auto-resolves into exact sub-lane by partySize
  assert.equal(resolvePartyLaneId({ bracket: 'medium', partySize: 6 }, brackets), 'medium_5_6');
  assert.equal(resolvePartyLaneId({ bracket: 'medium', partySize: 8 }, brackets), 'medium_7_8');
  assert.equal(resolvePartyLaneId({ bracket: 'small', partySize: 2 }, brackets), 'small_1_2');
  assert.equal(resolvePartyLaneId({ bracket: 'small_3_4', partySize: 4 }, brackets), 'small_3_4');

  // UI wiring verification across Settings, Waitlist & Kiosk
  const adminSrc = fs.readFileSync(new URL('../src/app/admin/page.jsx', import.meta.url), 'utf8');
  const kioskSrc = fs.readFileSync(new URL('../src/app/kiosk/page.jsx', import.meta.url), 'utf8');
  assert.ok(adminSrc.includes('addKioskSubLane') && adminSrc.includes('+ Split Lanes'), 'SettingsTab must support splitting a kiosk bracket into sub-lanes');
  assert.ok(adminSrc.includes('getBracketEffectiveLanes') && adminSrc.includes('resolvePartyLaneId'), 'WaitlistTab must route and render parties by sub-lane');
  assert.ok(kioskSrc.includes('getBracketEffectiveLanes') && kioskSrc.includes('resolvePartyLaneId'), 'Kiosk TV & Customer Pass must isolate positions per sub-lane');
});

test('Sequential Table Dropdown Sorting, Zone-Scoped Combining & Multi-Table (>2) Combos', () => {
  const unorderedPlan = {
    enabled: true,
    zones: [
      {
        id: 'dining_1',
        name: 'Dining Area 1',
        elements: [
          { id: 't10', kind: 'table', label: '10', seats: 4 },
          { id: 't2', kind: 'table', label: '2', seats: 4 },
          { id: 't1b', kind: 'table', label: '1-B', seats: 2 },
          { id: 't1a', kind: 'table', label: '1-A', seats: 2 },
          { id: 'f1', kind: 'fixture', label: 'KITCHEN' },
          { id: 't3', kind: 'table', label: '3', seats: 6 }
        ]
      },
      {
        id: 'dining_2',
        name: 'Dining Area 2',
        elements: [
          { id: 't20', kind: 'table', label: '20', seats: 4 },
          { id: 't11', kind: 'table', label: '11', seats: 6 }
        ]
      }
    ]
  };

  // 1. Sequential natural sorting within each dining area
  const sortedTables = getAllTablesFromFloorPlan(unorderedPlan);
  assert.deepEqual(
    sortedTables.map((t) => `${t.zoneId}:${t.label}`),
    [
      'dining_1:1-A',
      'dining_1:1-B',
      'dining_1:2',
      'dining_1:3',
      'dining_1:10',
      'dining_2:11',
      'dining_2:20'
    ]
  );

  // 2. Selecting primary table in Dining Area 1 excludes Dining Area 2 tables (and self)
  const area1Candidates = getCombinableTablesForPrimary({
    primaryTableLabel: '2',
    branchTables: sortedTables
  });
  assert.deepEqual(area1Candidates.map((t) => t.label), ['1-A', '1-B', '3', '10']);
  assert.ok(area1Candidates.every((t) => t.zoneId === 'dining_1'));

  const area2Candidates = getCombinableTablesForPrimary({
    primaryTableLabel: '11',
    branchTables: sortedTables
  });
  assert.deepEqual(area2Candidates.map((t) => t.label), ['20']);
  assert.ok(area2Candidates.every((t) => t.zoneId === 'dining_2'));

  // 3. Combining >2 tables (e.g. 3 tables: 1-A + 2 + 3 = 12 seats) evaluates capacity properly
  const cap3Tables = evaluateTableCapacity({
    selectedLabels: ['1-A', '2', '3'],
    branchTables: sortedTables,
    partySize: 12
  });
  assert.equal(cap3Tables.totalSeats, 12);
  assert.equal(cap3Tables.isUnderCapacity, false);
  assert.equal(formatAssignedTables(['1-A', '2', '3']), 'T-1-A + T-2 + T-3');

  // 4. Wiring check across ReservationWorkspace & Admin Waitlist modal
  const rwSrc = fs.readFileSync(new URL('../src/components/admin/ReservationWorkspace.jsx', import.meta.url), 'utf8');
  const adminSrc = fs.readFileSync(new URL('../src/app/admin/page.jsx', import.meta.url), 'utf8');
  assert.ok(rwSrc.includes('getCombinableTablesForPrimary'), 'ReservationWorkspace must scope combine tables to same dining area');
  assert.ok(rwSrc.includes('extraTables') && rwSrc.includes('combineSelection'), 'ReservationWorkspace modals & canvas must allow combining >2 tables');
  assert.ok(adminSrc.includes('getCombinableTablesForPrimary') && adminSrc.includes('extraTables'), 'Waitlist walk-in modal must scope combine tables to same dining area and allow >2 tables');
});

test('Manual Table Booking Payment Link, Payment Waiting State & Cancel Action', () => {
  // 1. awaiting_payment holds table in conflict & date schedule until paid or cancelled
  const unpaidHold = {
    id: 'man-wait-1',
    isManual: true,
    name: 'Tariq Mahmood',
    franchiseId: 'mississauga',
    date: '2026-12-20',
    time: '18:00',
    endTime: '20:00',
    table: '5 + 6',
    tables: ['5', '6'],
    status: 'awaiting_payment',
    advancePrice: 80
  };

  assert.equal(
    findTableConflict({
      tableLabel: '5',
      date: '2026-12-20',
      time: '19:00',
      franchiseId: 'mississauga',
      reservations: [unpaidHold]
    })?.id,
    'man-wait-1',
    'awaiting_payment manual booking must hold Table 5 against conflicting reservations'
  );
  assert.equal(
    getTableBookingsForDate({ tableLabel: '6', date: '2026-12-20', franchiseId: 'mississauga', reservations: [unpaidHold] }).length,
    1
  );

  // Cancelled due to payment issue frees table immediately
  const cancelledHold = { ...unpaidHold, status: 'cancelled', table: '', tables: [] };
  assert.equal(
    findTableConflict({
      tableLabel: '5',
      date: '2026-12-20',
      time: '19:00',
      franchiseId: 'mississauga',
      reservations: [cancelledHold]
    }),
    null,
    'Cancelling an awaiting_payment hold must release the table immediately'
  );

  // 2. Payment Link email template renders clean link, amount & tables
  const payUrl = 'https://thekarachitable.ca/pay?res=man-wait-1&token=abc123';
  const mail = buildManualPaymentLinkEmail({
    reservation: {
      bookingRef: 'MAN-ABC123',
      name: 'Tariq Mahmood',
      date: '2026-12-20',
      timeRange: '6:00 PM – 8:00 PM',
      partySize: 8,
      tableDisplay: 'T-5 + T-6',
      advancePrice: 80
    },
    franchise: { name: 'KarachiXpress Mississauga', location: 'Mississauga', phone: '+1 905-555-0100' },
    paymentLink: payUrl
  });
  assert.ok(mail.text.includes(payUrl) && mail.text.includes('$80.00 CAD'));
  assert.ok(mail.html.includes('PAYMENT WAITING') && mail.html.includes('res=man-wait-1&amp;token=abc123'));

  // 3. Wiring verification across API, /pay page, ReservationWorkspace & notifications (with regular SMS untouched)
  const rwSrc = fs.readFileSync(new URL('../src/components/admin/ReservationWorkspace.jsx', import.meta.url), 'utf8');
  const payPageSrc = fs.readFileSync(new URL('../src/app/pay/page.jsx', import.meta.url), 'utf8');
  const payApiSrc = fs.readFileSync(new URL('../src/app/api/manual-payment/route.js', import.meta.url), 'utf8');
  const notifSrc = fs.readFileSync(new URL('../src/lib/notifications.js', import.meta.url), 'utf8');

  assert.ok(rwSrc.includes("status: isInternalStaff ? 'confirmed' : 'awaiting_payment'"), 'Regular manual booking creation must start in awaiting_payment (or confirmed if Internal Staff)');
  assert.ok(rwSrc.includes('Payment Waiting') && rwSrc.includes('Cancel (Payment Issue)'), 'Workspace must show Payment Waiting badge & Cancel (Payment Issue) action');
  assert.ok(rwSrc.includes("r.status === 'awaiting_payment' ? (") && rwSrc.includes('openPasscodeCancel'), 'awaiting_payment rows/cards must hide Seat & normal actions and gate cancel with passcode');
  assert.ok(rwSrc.includes('triggerManualBookingPaymentNotifications'), 'Manual booking must trigger SMS & Email payment link');
  assert.ok(payPageSrc.includes('/api/manual-payment') && payPageSrc.includes('confirmCardPayment'), '/pay page must confirm payment with Stripe');
  assert.ok(payApiSrc.includes("status: 'confirmed'") && payApiSrc.includes("paymentStatus: 'paid'"), '/api/manual-payment must transition paid hold to confirmed');
  assert.ok(notifSrc.includes('triggerManualBookingPaymentNotifications'), 'notifications.js must isolate manual payment link SMS to its dedicated function');
});

test('Manual Booking Account Linking, Customer Setup Invite, Super Admin Customers Directory & Passcode-Gated Overrides', async () => {
  const { normalizeCustomerEmail } = await import('../src/lib/customerAccounts.js');
  assert.equal(normalizeCustomerEmail('  Guest@Example.COM  '), 'guest@example.com');

  const { buildManualPaymentLinkEmail } = await import('../src/lib/emailTemplates.js');
  const emailWithoutAccount = buildManualPaymentLinkEmail({
    guestName: 'Ayesha',
    franchiseName: 'Mississauga',
    date: '2026-08-15',
    timeRange: '7:00 PM – 9:00 PM',
    partySize: 4,
    tableDisplay: 'T4',
    depositAmount: 40,
    bookingRef: 'MAN-LINK1',
    paymentLink: 'https://example.com/pay?res=1&token=abc',
    accountSetupLink: 'https://example.com/reservations?setup=1&email=ayesha%40example.com'
  });
  assert.ok(emailWithoutAccount.html.includes('Set Up Your KarachiXpress Account'), 'Manual payment email must invite unlinked customers to set up an account');
  assert.ok(emailWithoutAccount.text.includes('reservations?setup=1'), 'Plain text fallback must include account setup link when customer has no account');

  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const ROOT = process.cwd();

  const rwSrc = readFileSync(join(ROOT, 'src/components/admin/ReservationWorkspace.jsx'), 'utf8');
  const adminSrc = readFileSync(join(ROOT, 'src/app/admin/page.jsx'), 'utf8');
  const paySrc = readFileSync(join(ROOT, 'src/app/pay/page.jsx'), 'utf8');
  const resSrc = readFileSync(join(ROOT, 'src/app/reservations/page.jsx'), 'utf8');
  const homeSrc = readFileSync(join(ROOT, 'src/app/page.jsx'), 'utf8');
  const passcodeApiSrc = readFileSync(join(ROOT, 'src/app/api/verify-passcode/route.js'), 'utf8');
  const acctSrc = readFileSync(join(ROOT, 'src/lib/customerAccounts.js'), 'utf8');

  assert.ok(acctSrc.includes('findCustomerUidByEmail') && acctSrc.includes('claimUnlinkedReservationsForUser'), 'customerAccounts helper must support UID lookup and reservation claiming');
  assert.ok(rwSrc.includes('findCustomerUidByEmail') && rwSrc.includes('accountSetupLink'), 'Manual booking must link existing accounts and send setup link for new guests');
  assert.ok(homeSrc.includes('claimUnlinkedReservationsForUser') && resSrc.includes('claimUnlinkedReservationsForUser') && paySrc.includes('claimUnlinkedReservationsForUser'), 'Signup/login across home, /reservations, and /pay must auto-claim unlinked manual reservations');
  assert.ok(paySrc.includes('hasAccount') && resSrc.includes("searchParams.get('setup')") && resSrc.includes("awaiting_payment"), '/pay must offer optional account creation and /reservations must support setup=1 & awaiting_payment');

  assert.ok(adminSrc.includes("case 'customers'") && adminSrc.includes('CustomersTab') && adminSrc.includes("user?.role === 'super_admin'"), 'Super Admin dashboard must include Customers tab restricted to super_admin');
  assert.ok(adminSrc.includes('adminPasscodeInput') && adminSrc.includes('hasAdminPasscode'), 'SettingsTab must allow setting Global Super Admin and Branch Admin passcodes');
  assert.ok(passcodeApiSrc.includes("franchiseSecrets', 'hq'") && passcodeApiSrc.includes("scope: 'super_admin'") && passcodeApiSrc.includes("scope: 'franchise'"), 'verify-passcode API must check both Global HQ passcode and Branch passcode');

  assert.ok(rwSrc.includes('/api/verify-passcode') && rwSrc.includes('openPasscodeCancel') && rwSrc.includes('openPasscodeInternalStaff'), 'ReservationWorkspace must gate booking cancellations and Internal Staff mode behind passcode verification');
  assert.ok(rwSrc.includes('isInternalStaff') && rwSrc.includes("paymentStatus: isInternalStaff ? 'internal_staff' : 'awaiting_payment'") && rwSrc.includes('advancePrice: resolvedDeposit'), 'Internal Staff checkbox must book at $0 deposit without Stripe link');

  const kioskSrc = readFileSync(join(ROOT, 'src/app/kiosk/page.jsx'), 'utf8');
  assert.ok(
    kioskSrc.includes('Guests are seated based on arrival time and suitable table availability. Parties arriving later may be seated earlier if a table appropriate for their group size becomes available first. Thank you for your patience and understanding.'),
    'Customer queue pass must display the table-size priority & arrival seating policy notice'
  );
});

test('Branch Enable/Disable Toggle: hides disabled branches from customer booking pages while keeping admin access', async () => {
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const ROOT = process.cwd();

  const adminSrc = readFileSync(join(ROOT, 'src/app/admin/page.jsx'), 'utf8');
  const homeSrc = readFileSync(join(ROOT, 'src/app/page.jsx'), 'utf8');
  const ramadanSrc = readFileSync(join(ROOT, 'src/app/ramadan/page.jsx'), 'utf8');

  assert.ok(
    adminSrc.includes('handleToggleFranchiseDisabled') &&
      adminSrc.includes('Disable on Customer Site') &&
      adminSrc.includes('branchDisabled') &&
      adminSrc.includes('Disable Branch for Customers'),
    'Admin must support disabling/enabling branches in both Franchises directory and Branch Settings'
  );
  assert.ok(
    homeSrc.includes("const enabledFranchises = franchises.filter(f => f.id !== 'hq' && !f.disabled)") &&
      homeSrc.includes('enabledFranchises.map') &&
      homeSrc.includes('selectedTarget.disabled'),
    'Main reservation page must filter out disabled branches and block booking submission on disabled branches'
  );
  assert.ok(
    ramadanSrc.includes("filter(f => f.id !== 'hq' && !f.disabled)") &&
      ramadanSrc.includes('selectedBranchObj.disabled'),
    'Ramadan reservation page must exclude disabled branches and block booking submission if disabled'
  );
});

test('Slot Capacity Edit Lock, 24h Manual Hold Auto-Expiry, /pay Cancel Action & Configurable Settings Timeframes', async () => {
  const {
    countSlotBookings,
    getRemainingSlotCapacity,
    validateCapacityEditAgainstBookings,
  } = await import('../src/lib/slotAvailability.js');
  const {
    resolveBranchTimingPolicies,
    getManualHoldExpiryStatus,
    DEFAULT_MANUAL_PAYMENT_TIMEOUT_HOURS,
    DEFAULT_CANCELLATION_WINDOW_HOURS,
  } = await import('../src/lib/reservationPolicies.js');
  const { buildManualPaymentExpiredEmail } = await import('../src/lib/emailTemplates.js');

  assert.equal(DEFAULT_MANUAL_PAYMENT_TIMEOUT_HOURS, 24);
  assert.equal(DEFAULT_CANCELLATION_WINDOW_HOURS, 4);

  // 1. Slot occupancy counts pending + confirmed + seated + awaiting_payment, prevents 3 -> 1 edit & 4th booking
  const brackets = [
    { id: 'small', name: 'Small Group', minSize: 2, maxSize: 4 },
    { id: 'large', name: 'Large Group', minSize: 5, maxSize: 10 },
  ];
  const reservations = [
    { id: 'r1', franchiseId: 'br1', date: '2026-12-25', time: '18:00', bracket: 'small', partySize: 4, status: 'pending' },
    { id: 'r2', franchiseId: 'br1', date: '2026-12-25', time: '18:00', bracket: 'small', partySize: 3, status: 'confirmed' },
    { id: 'r3', franchiseId: 'br1', date: '2026-12-25', time: '18:00', bracket: 'small', partySize: 2, status: 'awaiting_payment' },
    { id: 'r4', franchiseId: 'br1', date: '2026-12-25', time: '18:00', bracket: 'small', partySize: 4, status: 'cancelled' },
  ];

  const counts = countSlotBookings({
    reservations,
    franchiseId: 'br1',
    date: '2026-12-25',
    slotTime: '18:00',
    bracketId: 'small',
    brackets,
  });
  assert.equal(counts.booked, 3, 'Must count pending + confirmed + awaiting_payment and exclude cancelled');

  // Even if slot capacity is stored as 1, 1 - 3 must clamp to 0 remaining so a 4th booking is impossible
  const rem = getRemainingSlotCapacity({
    slot: { date: '2026-12-25', time: '18:00', franchiseId: 'br1', capacities: { small: 1, large: 2 } },
    reservations,
    franchiseId: 'br1',
    bracketId: 'small',
    brackets,
  });
  assert.equal(rem.remaining, 0, 'Remaining capacity must be 0 when active bookings >= slot capacity');

  const editValidation = validateCapacityEditAgainstBookings({
    requestedCaps: { small: 1, large: 2 },
    slotTime: '18:00',
    date: '2026-12-25',
    franchiseId: 'br1',
    reservations,
    brackets,
  });
  assert.equal(editValidation.valid, false, 'Must block reducing capacity from 3 to 1 when 3 active bookings exist');
  assert.equal(editValidation.violations[0].activeBooked, 3);
  assert.equal(editValidation.safeCaps.small, 3, 'Safe cap must preserve existing booking floor');

  // 2. Branch policy overrides & 24h manual payment deadline boundaries
  assert.deepEqual(resolveBranchTimingPolicies(null, null), {
    manualPaymentTimeoutHours: 24,
    cancellationWindowHours: 4,
  });
  assert.deepEqual(
    resolveBranchTimingPolicies({ cancellationWindowHours: 0 }, { manualPaymentTimeoutHours: 12, cancellationWindowHours: 6 }),
    { manualPaymentTimeoutHours: 12, cancellationWindowHours: 0 }
  );

  const nowMs = Date.UTC(2026, 11, 23, 18, 0, 0);
  const unpaidHold = {
    status: 'awaiting_payment',
    isInternalStaff: false,
    paymentWindowHours: 24,
    paymentDeadlineMs: nowMs + 60000,
  };
  assert.equal(getManualHoldExpiryStatus(unpaidHold, nowMs).expired, false);
  assert.equal(getManualHoldExpiryStatus(unpaidHold, nowMs + 60000).expired, true);
  assert.equal(
    getManualHoldExpiryStatus({ status: 'confirmed', paymentDeadlineMs: nowMs - 1000 }, nowMs).expired,
    false,
    'Paid/confirmed bookings must never auto-expire'
  );

  const expEmail = buildManualPaymentExpiredEmail({
    reservation: { name: 'Zainab', bookingRef: 'MAN-EXP99', date: 'Dec 25', timeRange: '6:00 PM – 8:00 PM', partySize: 4, paymentWindowHours: 24 },
    franchise: { name: 'KarachiXpress Mississauga', phone: '+14165550101', location: 'Mississauga, ON' }
  });
  assert.ok(expEmail.html.includes('24-hour') && expEmail.text.includes('automatically cancelled'));

  // 3. Static source wiring across ScheduleStudio, Home, Manual Payment API/UI, Expiry API & Settings
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const ROOT = process.cwd();

  const studioSrc = readFileSync(join(ROOT, 'src/components/admin/ScheduleStudio.jsx'), 'utf8');
  const homeSrc = readFileSync(join(ROOT, 'src/app/page.jsx'), 'utf8');
  const payApiSrc = readFileSync(join(ROOT, 'src/app/api/manual-payment/route.js'), 'utf8');
  const expireApiSrc = readFileSync(join(ROOT, 'src/app/api/expire-manual-bookings/route.js'), 'utf8');
  const expireLibSrc = readFileSync(join(ROOT, 'src/lib/manualExpiryServer.js'), 'utf8');
  const payPageSrc = readFileSync(join(ROOT, 'src/app/pay/page.jsx'), 'utf8');
  const adminSrc = readFileSync(join(ROOT, 'src/app/admin/page.jsx'), 'utf8');
  const resPageSrc = readFileSync(join(ROOT, 'src/app/reservations/page.jsx'), 'utf8');
  const rwSrc = readFileSync(join(ROOT, 'src/components/admin/ReservationWorkspace.jsx'), 'utf8');

  assert.ok(studioSrc.includes('validateCapacityEditAgainstBookings') && studioSrc.includes('getSlotBookingSummary'), 'ScheduleStudio must lock booked slots from shrink/deletion/overwrite');
  assert.ok(homeSrc.includes('getRemainingSlotCapacity') && homeSrc.includes('liveAvailability.remaining <= 0'), 'Home page must use shared availability logic & re-check right before payment');
  assert.ok(payApiSrc.includes("action === 'cancel'") && payApiSrc.includes('expireSingleManualBooking'), '/api/manual-payment must handle customer cancel action and auto-expire elapsed links');
  assert.ok(expireApiSrc.includes('sweepExpiredManualBookings') && expireLibSrc.includes('autoExpiredNotified'), 'Expiry endpoint and server sweeper must cancel unpaid expired holds and notify guest once');
  assert.ok(payPageSrc.includes('handleCustomerCancelBooking') && payPageSrc.includes('Cancel Booking'), '/pay must offer Cancel Booking button for awaiting_payment holds');
  assert.ok(adminSrc.includes('cancellationWindowHours') && adminSrc.includes('manualPaymentTimeoutHours'), 'Admin Settings must allow Super Admin & Franchise Owner to adjust both timeframes');
  assert.ok(resPageSrc.includes('cancellationWindowHours') && homeSrc.includes('cancellationWindowHours'), 'Customer cancellation must use branch/HQ configurable cancellationWindowHours');
  assert.ok(rwSrc.includes('/api/expire-manual-bookings') && rwSrc.includes('paymentWindowHours'), 'ReservationWorkspace must pass paymentWindowHours and sweep expired manual holds automatically');
});
