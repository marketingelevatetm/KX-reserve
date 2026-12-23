import { slotsOverlapBooking } from './floorPlanPresets.js';

export const BLOCKING_RESERVATION_STATUSES = [
  'pending',
  'confirmed',
  'seated',
  'awaiting_payment',
];

export function isReservationBlockingSlot(res) {
  if (!res) return false;
  return BLOCKING_RESERVATION_STATUSES.includes(String(res.status || '').toLowerCase());
}

export function doesReservationMatchFranchise(res, franchiseId) {
  if (!res) return false;
  if (!franchiseId || franchiseId === 'all' || franchiseId === 'hq') return true;
  if (!res.franchiseId || res.franchiseId === 'hq' || res.franchiseId === 'all') return true;
  return res.franchiseId === franchiseId;
}

export function getReservationTableWeight(res) {
  return Array.isArray(res?.tables) && res.tables.length > 1 ? res.tables.length : 1;
}

export function doesReservationMatchBracket(res, targetBracketId, brackets = []) {
  if (!targetBracketId) return true;
  if (res?.bracket === targetBracketId) return true;

  // Fallback for manual or legacy bookings where bracket ID is blank or matches a size bracket
  if (!res?.bracket && Array.isArray(brackets) && brackets.length > 0) {
    const bObj = brackets.find((b) => b.id === targetBracketId);
    const party = Number(res?.partySize) || 0;
    if (bObj && party >= Number(bObj.minSize || 1) && party <= Number(bObj.maxSize || 99)) {
      return true;
    }
  }
  return false;
}

/**
 * Counts live overlapping reservations against a specific date + time slot,
 * breaking down table occupancy per bracket and overall.
 */
export function countSlotBookings({
  reservations = [],
  franchiseId = '',
  date = '',
  slotTime = '',
  bracketId = null,
  brackets = [],
}) {
  const overlapping = (reservations || []).filter((r) => {
    if (!r || r.date !== date) return false;
    if (!isReservationBlockingSlot(r)) return false;
    if (!doesReservationMatchFranchise(r, franchiseId)) return false;
    return slotsOverlapBooking(slotTime, r);
  });

  const isBlockedByAdmin = overlapping.some((r) => r.blockCustomerSlots === true);

  const byBracket = {};
  let totalBooked = 0;

  overlapping.forEach((r) => {
    const weight = getReservationTableWeight(r);
    totalBooked += weight;

    if (r.bracket) {
      byBracket[r.bracket] = (byBracket[r.bracket] || 0) + weight;
    } else if (Array.isArray(brackets) && brackets.length > 0) {
      const party = Number(r.partySize) || 0;
      const matched =
        brackets.find((b) => party >= Number(b.minSize || 1) && party <= Number(b.maxSize || 99)) ||
        brackets[0];
      if (matched?.id) {
        byBracket[matched.id] = (byBracket[matched.id] || 0) + weight;
      }
    }
  });

  const bookedForBracket = bracketId
    ? overlapping
        .filter((r) => doesReservationMatchBracket(r, bracketId, brackets))
        .reduce((acc, r) => acc + getReservationTableWeight(r), 0)
    : totalBooked;

  return {
    booked: bookedForBracket,
    totalBooked,
    overlappingCount: overlapping.length,
    isBlockedByAdmin,
    byBracket,
  };
}

/**
 * Computes exact remaining table capacity on a slot document for a target party bracket.
 */
export function getRemainingSlotCapacity({
  slot,
  reservations = [],
  franchiseId = '',
  bracketId = '',
  brackets = [],
}) {
  if (!slot) {
    return { cap: 0, booked: 0, remaining: 0, totalBooked: 0, isBlockedByAdmin: false };
  }

  let cap = 0;
  if (slot.capacities && slot.capacities[bracketId] !== undefined) {
    cap = Number(slot.capacities[bracketId]) || 0;
  } else if (bracketId === 'small') {
    cap = Number(slot.capSmall) || 0;
  } else if (bracketId === 'large') {
    cap = Number(slot.capLarge) || 0;
  }

  const counts = countSlotBookings({
    reservations,
    franchiseId: franchiseId || slot.franchiseId || '',
    date: slot.date,
    slotTime: slot.time,
    bracketId,
    brackets,
  });

  return {
    cap,
    booked: counts.booked,
    totalBooked: counts.totalBooked,
    isBlockedByAdmin: counts.isBlockedByAdmin,
    remaining: counts.isBlockedByAdmin ? 0 : Math.max(0, cap - counts.booked),
  };
}

/**
 * Checks whether a requested capacity map `{ [bracketId]: number }` would drop
 * any bracket below its existing active bookings on that date & time.
 */
export function validateCapacityEditAgainstBookings({
  requestedCaps = {},
  slotTime = '',
  date = '',
  franchiseId = '',
  reservations = [],
  brackets = [],
}) {
  const counts = countSlotBookings({
    reservations,
    franchiseId,
    date,
    slotTime,
    bracketId: null,
    brackets,
  });

  const violations = [];
  const safeCaps = { ...requestedCaps };
  const keys = Array.from(new Set([...Object.keys(requestedCaps), ...Object.keys(counts.byBracket)]));

  for (const key of keys) {
    const activeBooked = counts.byBracket[key] || 0;
    const requested = Math.max(0, Number(requestedCaps[key] ?? 0) || 0);
    if (requested < activeBooked) {
      const bObj = (brackets || []).find((b) => b.id === key);
      violations.push({
        bracketId: key,
        bracketName: bObj?.name || key,
        requested,
        activeBooked,
      });
      safeCaps[key] = activeBooked;
    }
  }

  return {
    valid: violations.length === 0,
    violations,
    safeCaps,
    byBracket: counts.byBracket,
    totalBooked: counts.totalBooked,
  };
}
