import {
  collection,
  addDoc,
  doc,
  updateDoc,
  serverTimestamp
} from 'firebase/firestore';
import { formatPhoneNumber } from './phoneUtils';
import {
  findTableConflict,
  formatBookingTimeRange,
  timeToMinutes
} from './floorPlanPresets';

/**
 * Shared Reservation / Manual Table / Walk-In Table Block creator & updater.
 * Used identically by both:
 *  - ReservationWorkspace manual table bookings ("Book Table Manually")
 *  - WaitlistTab seated walk-ins ("Seat + Block Table" / "Seated")
 *
 * Ensures every manual hold and walk-in occupies the same `reservations` schema,
 * enforces table overlap checks, and appears uniformly on the Floor Plan, Schedule Inspector,
 * Chef Receipt Rail, List View, and online capacity checks.
 */
export async function saveTableReservationBlock({
  db,
  franchise,
  reservations = [],
  name,
  phone = '',
  email = '',
  partySize = 2,
  date,
  fromTime,
  toTime,
  tablesToBook = [],
  bracketId = '',
  source = 'manual', // 'manual' | 'walkin'
  status = 'confirmed', // 'confirmed' for manual reservation, 'seated' for walk-in
  blockCustomerSlots = true,
  waitlistId = null,
  existingReservationId = null,
  bookingRefPrefix = null,
  advancePrice = null,
  paymentStatus = null,
  paymentToken = null,
  paymentWindowHours = null,
  paymentDeadlineMs = null,
  userId = null,
  isInternalStaff = false
}) {
  if (!db) throw new Error('Firestore instance is required.');
  if (!franchise?.id) throw new Error('Branch / Franchise is required.');
  if (!date || !fromTime || !toTime) throw new Error('Date, From time, and To time are required.');

  const isWalkin = source === 'walkin';
  const fromMins = timeToMinutes(fromTime);
  const toMins = timeToMinutes(toTime);
  if (toMins <= fromMins && (!isWalkin || fromTime !== '23:59')) {
    throw new Error('"To" time must be later than "From" time.');
  }

  const cleanTables = (Array.isArray(tablesToBook) ? tablesToBook : [])
    .map((t) => String(t || '').trim().replace(/^T-/i, ''))
    .filter(Boolean);

  for (const tblLabel of cleanTables) {
    const conflict = findTableConflict({
      tableLabel: tblLabel,
      date,
      time: fromTime,
      endTime: toTime,
      franchiseId: franchise.id,
      reservations,
      ignoreReservationId: existingReservationId || null
    });
    if (conflict) {
      throw new Error(
        `Conflict: Table ${tblLabel} is already occupied/booked on ${date} by ${conflict.name} (${formatBookingTimeRange(conflict)}).`
      );
    }
  }

  const pSize = Math.max(1, parseInt(partySize, 10) || 1);
  const branchBrackets = franchise.partyBrackets || [];
  const matchedBracket =
    (bracketId ? branchBrackets.find((b) => b.id === bracketId) : null) ||
    branchBrackets.find((b) => pSize >= Number(b.minSize) && pSize <= Number(b.maxSize)) ||
    branchBrackets[0] ||
    null;

  const formattedPhone = phone && String(phone).trim() ? formatPhoneNumber(String(phone).trim()) : '';
  const prefix = bookingRefPrefix || (isWalkin ? 'WK-' : 'MAN-');
  const existingDoc = existingReservationId
    ? reservations.find((r) => r.id === existingReservationId)
    : null;
  const bookingRef = existingDoc?.bookingRef || `${prefix}${Math.random().toString(36).substring(2, 8).toUpperCase()}`;

  const effectiveToken =
    paymentToken ||
    existingDoc?.paymentToken ||
    (status === 'awaiting_payment'
      ? (typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID().replace(/-/g, '')
          : Math.random().toString(36).slice(2) + Date.now().toString(36))
      : '');
  const resolvedAdvancePrice = isInternalStaff
    ? 0
    : (advancePrice !== null && advancePrice !== undefined && advancePrice !== ''
        ? Math.max(1, Number(advancePrice) || 0)
        : (Number(matchedBracket?.advancePrice) || pSize * 10));

  const resolvedWindowHours =
    Number.isFinite(Number(paymentWindowHours)) && Number(paymentWindowHours) >= 1
      ? Number(paymentWindowHours)
      : Number.isFinite(Number(franchise?.manualPaymentTimeoutHours)) && Number(franchise.manualPaymentTimeoutHours) >= 1
      ? Number(franchise.manualPaymentTimeoutHours)
      : 24;
  const resolvedDeadlineMs =
    status === 'awaiting_payment' && !isInternalStaff
      ? (Number.isFinite(Number(paymentDeadlineMs)) && Number(paymentDeadlineMs) > 0
          ? Number(paymentDeadlineMs)
          : Date.now() + resolvedWindowHours * 3600 * 1000)
      : null;

  const cleanEmail = String(email || '').trim();
  const emailLower = cleanEmail.toLowerCase();

  const payload = {
    bookingRef,
    franchiseId: franchise.id,
    franchiseName: franchise.name || '',
    userId: userId || (isWalkin ? 'walkin_guest' : 'admin_manual'),
    name: String(name || (isWalkin ? 'Walk-in Guest' : 'Guest')).trim(),
    phone: formattedPhone,
    email: cleanEmail,
    ...(emailLower ? { emailLower } : {}),
    partySize: pSize,
    bracket: bracketId || (matchedBracket ? matchedBracket.id : 'small'),
    date,
    time: fromTime,
    endTime: toTime,
    table: cleanTables.join(' + '),
    tables: cleanTables,
    isCombined: cleanTables.length > 1,
    isManual: true,
    isWalkinBlock: isWalkin,
    isInternalStaff: Boolean(isInternalStaff),
    source: isWalkin ? 'walkin' : 'manual',
    waitlistId: waitlistId || null,
    blockCustomerSlots: Boolean(blockCustomerSlots),
    status,
    paymentStatus: paymentStatus || (isWalkin ? 'walkin' : (isInternalStaff ? 'internal_staff' : (status === 'awaiting_payment' ? 'awaiting_payment' : 'manual_admin'))),
    ...(isWalkin ? {} : { advancePrice: resolvedAdvancePrice }),
    ...(effectiveToken ? { paymentToken: effectiveToken } : {}),
    ...(resolvedDeadlineMs ? { paymentWindowHours: resolvedWindowHours, paymentDeadlineMs: resolvedDeadlineMs } : {}),
    timestamp: existingDoc?.timestamp || Date.now()
  };

  if (existingReservationId && existingDoc && !['declined', 'cancelled', 'completed'].includes(existingDoc.status)) {
    await updateDoc(doc(db, 'reservations', existingReservationId), payload);
    return { id: existingReservationId, ...payload };
  }

  const docRef = await addDoc(collection(db, 'reservations'), {
    ...payload,
    createdAt: serverTimestamp()
  });
  return { id: docRef.id, ...payload };
}
